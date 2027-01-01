package oracle

import (
	"regexp"
	"strings"
)

var (
	reSSN            = regexp.MustCompile(`\b\d{3}-\d{2}-\d{4}\b`)
	reCreditCard     = regexp.MustCompile(`\b(?:\d[ -]*?){13,19}\b`)
	rePEMPrivateKey  = regexp.MustCompile(`-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----`)
	reLabeledHexKey  = regexp.MustCompile(`(?i)(?:private[_ -]?key|privkey|secret[_ -]?key|seed|mnemonic|\bkey\s*[:=])[^a-f0-9x]{0,12}(0x[0-9a-fA-F]{64}|[0-9a-fA-F]{64})\b`)
	reGoogleAPIKey   = regexp.MustCompile(`\bAIza[0-9A-Za-z\-_]{35}\b`)
	reGeminiAQKey    = regexp.MustCompile(`\bAQ\.[0-9A-Za-z\-_]{30,}\b`)
	reOpenAIStyleKey = regexp.MustCompile(`\bsk-[0-9A-Za-z\-_]{20,}\b`)
	reGitHubToken    = regexp.MustCompile(`\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{30,}\b`)
	reBearerToken    = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9\-._~+/]{20,}=*`)
	reEmail          = regexp.MustCompile(`\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b`)
	rePhone          = regexp.MustCompile(`(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b`)
)

// SanitizeAndDetectPII deterministically detects and redacts PII/secrets in text.
// This runs strictly in Go code; gemini-decision-2 never performs redaction.
func SanitizeAndDetectPII(input string) (string, []PIIFinding) {
	if input == "" {
		return "", nil
	}
	var findings []PIIFinding
	out := input

	replaceAll := func(re *regexp.Regexp, typ string) {
		out = re.ReplaceAllStringFunc(out, func(m string) string {
			findings = append(findings, PIIFinding{Type: typ, Preview: maskPreview(m)})
			return "[REDACTED:" + typ + "]"
		})
	}

	replaceAll(rePEMPrivateKey, "PEM_PRIVATE_KEY")
	out = reLabeledHexKey.ReplaceAllStringFunc(out, func(m string) string {
		sub := reLabeledHexKey.FindStringSubmatchIndex(m)
		if len(sub) < 4 {
			return m
		}
		keyVal := m[sub[2]:sub[3]]
		findings = append(findings, PIIFinding{Type: "PRIVATE_KEY", Preview: maskPreview(keyVal)})
		return m[:sub[2]] + "[REDACTED:PRIVATE_KEY]" + m[sub[3]:]
	})
	replaceAll(reGoogleAPIKey, "API_KEY")
	replaceAll(reGeminiAQKey, "API_KEY")
	replaceAll(reOpenAIStyleKey, "API_KEY")
	replaceAll(reGitHubToken, "API_TOKEN")
	replaceAll(reBearerToken, "BEARER_TOKEN")
	replaceAll(reSSN, "SSN")

	// Credit cards require Luhn checksum verification to avoid invoice-ID false positives.
	out = reCreditCard.ReplaceAllStringFunc(out, func(m string) string {
		digits := onlyDigits(m)
		if len(digits) < 13 || len(digits) > 19 || !luhnValid(digits) {
			return m
		}
		findings = append(findings, PIIFinding{Type: "CREDIT_CARD", Preview: maskPreview(digits)})
		return "[REDACTED:CREDIT_CARD]"
	})

	replaceAll(reEmail, "EMAIL")
	replaceAll(rePhone, "PHONE")
	return out, findings
}

func sanitizeMap(m map[string]any, findings *[]PIIFinding) map[string]any {
	out := make(map[string]any, len(m))
	for k, v := range m {
		switch val := v.(type) {
		case string:
			redacted, f := SanitizeAndDetectPII(val)
			out[k] = redacted
			*findings = append(*findings, f...)
		case map[string]any:
			out[k] = sanitizeMap(val, findings)
		case []any:
			arr := make([]any, len(val))
			for i, elem := range val {
				switch e := elem.(type) {
				case string:
					redacted, f := SanitizeAndDetectPII(e)
					arr[i] = redacted
					*findings = append(*findings, f...)
				case map[string]any:
					arr[i] = sanitizeMap(e, findings)
				default:
					arr[i] = elem
				}
			}
			out[k] = arr
		default:
			out[k] = v
		}
	}
	return out
}

func onlyDigits(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func luhnValid(digits string) bool {
	sum := 0
	alt := false
	for i := len(digits) - 1; i >= 0; i-- {
		d := int(digits[i] - '0')
		if alt {
			d *= 2
			if d > 9 {
				d -= 9
			}
		}
		sum += d
		alt = !alt
	}
	return sum%10 == 0
}

func maskPreview(s string) string {
	if len(s) <= 6 {
		return "***"
	}
	return s[:3] + "..." + s[len(s)-2:]
}
