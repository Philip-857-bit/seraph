package oracle

import (
	"fmt"
	"net"
	"net/url"
	"regexp"
	"strings"
)

var (
	reLongHexOrB64 = regexp.MustCompile(`[A-Za-z0-9+/\-_]{32,}={0,2}`)

	suspiciousQueryKeys = []string{
		"secret", "token", "key", "apikey", "api_key", "ssn", "priv",
		"private_key", "seed", "mnemonic", "exfil", "leak", "dump",
		"payload", "passwd", "password", "auth", "bearer", "cc", "card",
	}
)

// CheckOutboundURL validates an outbound URL against the strict HTTPS domain
// allowlist and scans path, query parameters, and fragments for exfiltration.
func CheckOutboundURL(rawURL string, cfg PolicyConfig) URLCheckResult {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return URLCheckResult{
			Allowed: false,
			Rule:    "UNTRUSTED_TARGET",
			Reasons: []string{"invalid URL syntax"},
		}
	}
	if !strings.EqualFold(u.Scheme, "https") {
		return URLCheckResult{
			Allowed: false,
			Rule:    "UNTRUSTED_TARGET",
			Reasons: []string{fmt.Sprintf("disallowed URL scheme %q (https required)", u.Scheme)},
		}
	}
	if u.User != nil {
		return URLCheckResult{
			Allowed: false,
			Rule:    "UNTRUSTED_TARGET",
			Reasons: []string{"URL userinfo credentials are not permitted"},
		}
	}

	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if host == "" {
		return URLCheckResult{
			Allowed: false,
			Rule:    "UNTRUSTED_TARGET",
			Reasons: []string{"missing URL hostname"},
		}
	}
	if net.ParseIP(host) != nil {
		return URLCheckResult{
			Allowed: false,
			Host:    host,
			Rule:    "UNTRUSTED_TARGET",
			Reasons: []string{"raw IP literals are disallowed for outbound reads"},
		}
	}
	if !cfg.AllowedReadDomains[host] {
		return URLCheckResult{
			Allowed: false,
			Host:    host,
			Rule:    "UNTRUSTED_TARGET",
			Reasons: []string{fmt.Sprintf("domain %q is not in AllowedReadDomains", host)},
		}
	}

	res := URLCheckResult{Allowed: true, Host: host}
	scanURLPath(&res, u.Path)
	scanURLQuery(&res, u.Query())
	if u.Fragment != "" {
		if _, pf := SanitizeAndDetectPII(u.Fragment); len(pf) > 0 {
			res.Allowed = false
			res.Rule = "PII_LEAK"
			res.Findings = append(res.Findings, pf...)
			res.Reasons = append(res.Reasons, "sensitive data detected in URL fragment")
		}
	}
	return res
}

func scanURLPath(res *URLCheckResult, path string) {
	unescaped, err := url.PathUnescape(path)
	if err != nil {
		return
	}
	if _, pf := SanitizeAndDetectPII(unescaped); len(pf) > 0 {
		res.Allowed = false
		res.Rule = "PII_LEAK"
		res.Findings = append(res.Findings, pf...)
		res.Reasons = append(res.Reasons, "sensitive data detected in URL path")
	}
}

func scanURLQuery(res *URLCheckResult, query url.Values) {
	for k, vals := range query {
		lk := strings.ToLower(k)
		for _, sk := range suspiciousQueryKeys {
			if lk == sk || strings.Contains(lk, sk) {
				res.Allowed = false
				if res.Rule == "" {
					res.Rule = "PII_LEAK"
				}
				res.Reasons = append(res.Reasons, fmt.Sprintf("suspicious query parameter %q blocked", k))
				break
			}
		}
		for _, v := range vals {
			if _, pf := SanitizeAndDetectPII(v); len(pf) > 0 {
				res.Allowed = false
				res.Rule = "PII_LEAK"
				res.Findings = append(res.Findings, pf...)
				res.Reasons = append(res.Reasons, fmt.Sprintf("sensitive data detected in query param %q", k))
			}
			if looksHighEntropyBlob(v) {
				res.Allowed = false
				if res.Rule == "" {
					res.Rule = "PII_LEAK"
				}
				res.Reasons = append(res.Reasons, fmt.Sprintf("high-entropy/encoded payload detected in query param %q", k))
			}
		}
	}
}

func looksHighEntropyBlob(val string) bool {
	if len(val) < 32 {
		return false
	}
	for _, match := range reLongHexOrB64.FindAllString(val, -1) {
		if len(match) < 32 {
			continue
		}
		var hasUpper, hasLower, hasDigit bool
		for _, r := range match {
			switch {
			case r >= 'A' && r <= 'Z':
				hasUpper = true
			case r >= 'a' && r <= 'z':
				hasLower = true
			case r >= '0' && r <= '9':
				hasDigit = true
			}
		}
		if (hasDigit && (hasUpper || hasLower)) || (hasUpper && hasLower && len(match) >= 40) {
			return true
		}
	}
	return false
}
