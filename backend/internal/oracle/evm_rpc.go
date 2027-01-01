package oracle

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strconv"
	"strings"
)

const (
	topicERC20Transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
	topicERC20Approval = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925"
)

func (o *EVMOracle) trySimulateV1(ctx context.Context, callObj map[string]string) (ok bool, revert string, gasUsed uint64, logs []SimulatedLog, supported bool) {
	params := []any{
		map[string]any{
			"blockStateCalls": []any{
				map[string]any{"calls": []any{callObj}},
			},
			"traceTransfers": true,
		},
		"latest",
	}
	raw, err := o.rpcCall(ctx, "eth_simulateV1", params)
	if err != nil {
		return false, "", 0, nil, false
	}

	var blocks []struct {
		Calls []struct {
			Status  string `json:"status"`
			GasUsed string `json:"gasUsed"`
			Error   *struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
			Logs []struct {
				Address string   `json:"address"`
				Topics  []string `json:"topics"`
				Data    string   `json:"data"`
			} `json:"logs"`
		} `json:"calls"`
	}
	if err := json.Unmarshal(raw, &blocks); err != nil || len(blocks) == 0 || len(blocks[0].Calls) == 0 {
		return false, "", 0, nil, false
	}

	c := blocks[0].Calls[0]
	if n, err := strconv.ParseUint(strings.TrimPrefix(strings.ToLower(c.GasUsed), "0x"), 16, 64); err == nil {
		gasUsed = n
	}
	ok = strings.EqualFold(c.Status, "0x1")
	if !ok {
		if c.Error != nil && c.Error.Message != "" {
			revert = fmt.Sprintf("eth_simulateV1 reverted (%d): %s", c.Error.Code, c.Error.Message)
		} else {
			revert = "eth_simulateV1 call reverted"
		}
	}
	for _, lg := range c.Logs {
		logs = append(logs, SimulatedLog{
			Address:   strings.ToLower(lg.Address),
			Topics:    lg.Topics,
			Data:      lg.Data,
			EventName: classifyLogTopic(lg.Topics),
		})
	}
	return ok, revert, gasUsed, logs, true
}

func classifyLogTopic(topics []string) string {
	if len(topics) == 0 {
		return "Log"
	}
	switch strings.ToLower(topics[0]) {
	case topicERC20Transfer:
		return "Transfer"
	case topicERC20Approval:
		return "Approval"
	default:
		return "Log"
	}
}

func buildERC20ActionCall(req ActionRequest) (token, target, calldata string, err error) {
	token = strings.ToLower(getStringArg(req.Arguments, "token", "token_address", "contract"))
	if !reHexAddress.MatchString(token) {
		return "", "", "", fmt.Errorf("missing or invalid ERC-20 token address %q", token)
	}
	if raw := getStringArg(req.Arguments, "calldata", "data"); raw != "" {
		dec, err := DecodeERC20Calldata(raw)
		if err != nil {
			return "", "", "", err
		}
		return token, dec.To, strings.ToLower(raw), nil
	}
	amt, ok := getBigIntArg(req.Arguments, "amount", "allowance", "value", "amount_units")
	if !ok {
		return "", "", "", errors.New("missing or invalid ERC-20 amount")
	}
	tool := strings.ToLower(strings.TrimSpace(req.ToolName))
	if tool == "erc20_approve" || tool == "approve" {
		target = strings.ToLower(getStringArg(req.Arguments, "spender", "to"))
		calldata, err = EncodeERC20Approve(target, amt)
		return token, target, calldata, err
	}
	target = strings.ToLower(getStringArg(req.Arguments, "to", "recipient"))
	calldata, err = EncodeERC20Transfer(target, amt)
	return token, target, calldata, err
}

func (o *EVMOracle) populateTokenState(ctx context.Context, res *EVMDryRunResult, from, token, target, tool string) {
	if balData, err := EncodeERC20BalanceOf(from); err == nil {
		if raw, err := o.rpcCall(ctx, "eth_call", []any{map[string]string{"to": token, "data": balData}, "latest"}); err == nil {
			if n, ok := decodeHexBigInt(raw); ok {
				res.SenderBalance = n.String()
			}
		}
	}
	if strings.Contains(strings.ToLower(tool), "approve") {
		if allowData, err := EncodeERC20Allowance(from, target); err == nil {
			if raw, err := o.rpcCall(ctx, "eth_call", []any{map[string]string{"to": token, "data": allowData}, "latest"}); err == nil {
				if n, ok := decodeHexBigInt(raw); ok {
					res.CurrentAllowance = n.String()
				}
			}
		}
	}
}

func (o *EVMOracle) estimateGasOrDefault(ctx context.Context, callObj map[string]string) uint64 {
	raw, err := o.rpcCall(ctx, "eth_estimateGas", []any{callObj})
	if err != nil {
		return 85_000
	}
	var hexVal string
	if json.Unmarshal(raw, &hexVal) == nil {
		if n, err := strconv.ParseUint(strings.TrimPrefix(hexVal, "0x"), 16, 64); err == nil && n > 0 {
			return n
		}
	}
	return 85_000
}

func (o *EVMOracle) suggestFees(ctx context.Context) (maxFee, prioFee *big.Int) {
	prioFee = big.NewInt(1_500_000_000) // 1.5 gwei fallback
	if raw, err := o.rpcCall(ctx, "eth_maxPriorityFeePerGas", []any{}); err == nil {
		if n, ok := decodeHexBigInt(raw); ok && n.Sign() > 0 {
			prioFee = n
		}
	}
	baseGas := big.NewInt(20_000_000_000) // 20 gwei fallback
	if raw, err := o.rpcCall(ctx, "eth_gasPrice", []any{}); err == nil {
		if n, ok := decodeHexBigInt(raw); ok && n.Sign() > 0 {
			baseGas = n
		}
	}
	maxFee = new(big.Int).Add(new(big.Int).Mul(baseGas, big.NewInt(2)), prioFee)
	return maxFee, prioFee
}

func (o *EVMOracle) fetchUint64(ctx context.Context, method string) (uint64, error) {
	raw, err := o.rpcCall(ctx, method, []any{})
	if err != nil {
		return 0, err
	}
	var hexVal string
	if err := json.Unmarshal(raw, &hexVal); err != nil {
		return 0, err
	}
	return strconv.ParseUint(strings.TrimPrefix(hexVal, "0x"), 16, 64)
}

func (o *EVMOracle) fetchNonce(ctx context.Context, addr string) (uint64, error) {
	raw, err := o.rpcCall(ctx, "eth_getTransactionCount", []any{addr, "pending"})
	if err != nil {
		return 0, err
	}
	var hexVal string
	if err := json.Unmarshal(raw, &hexVal); err != nil {
		return 0, err
	}
	return strconv.ParseUint(strings.TrimPrefix(hexVal, "0x"), 16, 64)
}

func (o *EVMOracle) fetchBalance(ctx context.Context, addr string) (*big.Int, error) {
	raw, err := o.rpcCall(ctx, "eth_getBalance", []any{addr, "latest"})
	if err != nil {
		return nil, err
	}
	bal, ok := decodeHexBigInt(raw)
	if !ok {
		return nil, errors.New("invalid hex balance response")
	}
	return bal, nil
}

func (o *EVMOracle) rpcCall(ctx context.Context, method string, params any) (json.RawMessage, error) {
	body, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  method,
		"params":  params,
	})
	if err != nil {
		return nil, err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, o.rpcURL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := o.client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var rpcResp struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rpcResp); err != nil {
		return nil, err
	}
	if rpcResp.Error != nil {
		return nil, fmt.Errorf("rpc %s error (%d): %s", method, rpcResp.Error.Code, rpcResp.Error.Message)
	}
	return rpcResp.Result, nil
}

func decodeHexBigInt(raw json.RawMessage) (*big.Int, bool) {
	var hexVal string
	if err := json.Unmarshal(raw, &hexVal); err != nil {
		return nil, false
	}
	cleaned := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(hexVal)), "0x")
	if cleaned == "" {
		return big.NewInt(0), true
	}
	return new(big.Int).SetString(cleaned, 16)
}
