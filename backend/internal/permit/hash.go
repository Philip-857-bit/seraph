package permit

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// ActionPayload is the canonicalized description of a proposed tool call.
// Go always computes the SHA-256 action_hash from this struct; LLMs never
// compute or verify hashes.
type ActionPayload struct {
	ToolName      string         `json:"tool_name"`
	ActionType    string         `json:"action_type"`
	Target        string         `json:"target"`
	Arguments     map[string]any `json:"arguments"`
	ChainID       int64          `json:"chain_id"`
	PolicyVersion string         `json:"policy_version"`
}

// ComputeActionHash canonicalizes payload into deterministic UTF-8 key-sorted JSON
// and returns its lowercase hex SHA-256 digest along with the canonical bytes.
func ComputeActionHash(payload ActionPayload) (string, []byte, error) {
	normalized := ActionPayload{
		ToolName:      strings.TrimSpace(payload.ToolName),
		ActionType:    strings.TrimSpace(payload.ActionType),
		Target:        strings.TrimSpace(payload.Target),
		Arguments:     payload.Arguments,
		ChainID:       payload.ChainID,
		PolicyVersion: strings.TrimSpace(payload.PolicyVersion),
	}
	if normalized.Arguments == nil {
		normalized.Arguments = map[string]any{}
	}

	canonical, err := CanonicalJSON(normalized)
	if err != nil {
		return "", nil, fmt.Errorf("canonicalize action payload: %w", err)
	}
	sum := sha256.Sum256(canonical)
	return hex.EncodeToString(sum[:]), canonical, nil
}

// CanonicalJSON serializes v into deterministic JSON with object keys sorted
// lexicographically by UTF-8 byte order, no insignificant whitespace, and
// preserved exact numeric representations via json.Number.
func CanonicalJSON(v any) ([]byte, error) {
	var rawBuf bytes.Buffer
	enc := json.NewEncoder(&rawBuf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, fmt.Errorf("encode value: %w", err)
	}

	dec := json.NewDecoder(&rawBuf)
	dec.UseNumber()
	var generic any
	if err := dec.Decode(&generic); err != nil {
		return nil, fmt.Errorf("decode generic JSON: %w", err)
	}

	var out bytes.Buffer
	if err := writeCanonical(&out, generic); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func writeCanonical(buf *bytes.Buffer, v any) error {
	switch val := v.(type) {
	case nil:
		buf.WriteString("null")
	case bool:
		if val {
			buf.WriteString("true")
		} else {
			buf.WriteString("false")
		}
	case json.Number:
		s := val.String()
		if s == "" {
			return fmt.Errorf("empty json.Number")
		}
		if _, err := strconv.ParseFloat(s, 64); err != nil {
			// Verify integer numbers of arbitrary precision (e.g., uint256).
			if !isValidJSONInteger(s) {
				return fmt.Errorf("invalid json.Number %q", s)
			}
		}
		buf.WriteString(s)
	case string:
		encoded, err := encodeJSONString(val)
		if err != nil {
			return err
		}
		buf.Write(encoded)
	case []any:
		buf.WriteByte('[')
		for i, elem := range val {
			if i > 0 {
				buf.WriteByte(',')
			}
			if err := writeCanonical(buf, elem); err != nil {
				return err
			}
		}
		buf.WriteByte(']')
	case map[string]any:
		keys := make([]string, 0, len(val))
		for k := range val {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		buf.WriteByte('{')
		for i, k := range keys {
			if i > 0 {
				buf.WriteByte(',')
			}
			encodedKey, err := encodeJSONString(k)
			if err != nil {
				return err
			}
			buf.Write(encodedKey)
			buf.WriteByte(':')
			if err := writeCanonical(buf, val[k]); err != nil {
				return err
			}
		}
		buf.WriteByte('}')
	default:
		return fmt.Errorf("unsupported canonical JSON type %T", v)
	}
	return nil
}

func encodeJSONString(s string) ([]byte, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(s); err != nil {
		return nil, err
	}
	// Strip trailing newline added by json.Encoder.Encode.
	out := b.Bytes()
	if len(out) > 0 && out[len(out)-1] == '\n' {
		out = out[:len(out)-1]
	}
	return out, nil
}

func isValidJSONInteger(s string) bool {
	if s == "" {
		return false
	}
	i := 0
	if s[0] == '-' {
		i = 1
	}
	if i >= len(s) {
		return false
	}
	for ; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}
