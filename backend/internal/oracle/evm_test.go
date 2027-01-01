package oracle

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/decred/dcrd/dcrec/secp256k1/v4/ecdsa"

	"github.com/Philip-857-bit/seraph/backend/internal/permit"
)

// Test-only dummy secp256k1 key (NOT a funded wallet; never use in production).
const testPrivKeyHex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

func TestERC20EncodeDecodeRoundTrip(t *testing.T) {
	to := "0x1111111111111111111111111111111111111111"
	amt := big.NewInt(250_000_000)

	cd, err := EncodeERC20Transfer(to, amt)
	if err != nil {
		t.Fatalf("EncodeERC20Transfer error = %v", err)
	}
	dec, err := DecodeERC20Calldata(cd)
	if err != nil || dec.Function != "transfer" || dec.To != to || dec.Amount.Cmp(amt) != 0 {
		t.Fatalf("unexpected transfer round-trip: %+v err=%v", dec, err)
	}

	appCD, err := EncodeERC20Approve(to, amt)
	if err != nil {
		t.Fatalf("EncodeERC20Approve error = %v", err)
	}
	decApp, err := DecodeERC20Calldata(appCD)
	if err != nil || decApp.Function != "approve" || decApp.To != to || decApp.Amount.Cmp(amt) != 0 {
		t.Fatalf("unexpected approve round-trip: %+v err=%v", decApp, err)
	}
}

func TestRLPAndEIP1559SignRecover(t *testing.T) {
	if got := rlpEncodeBigInt(big.NewInt(0)); hex.EncodeToString(got) != "80" {
		t.Fatalf("expected 0x80 for zero RLP int, got %x", got)
	}
	longStr := make([]byte, 60)
	if got := rlpEncodeBytes(longStr); got[0] != 0xb8 || got[1] != 60 {
		t.Fatalf("unexpected long string RLP prefix: %x", got[:2])
	}

	addr, err := AddressFromPrivateKey(testPrivKeyHex)
	if err != nil || !reHexAddress.MatchString(addr) {
		t.Fatalf("AddressFromPrivateKey failed: addr=%q err=%v", addr, err)
	}

	dataHex, _ := EncodeERC20Transfer("0x1111111111111111111111111111111111111111", big.NewInt(250_000_000))
	dataBytes, _ := hex.DecodeString(strings.TrimPrefix(dataHex, "0x"))
	tx := EIP1559Tx{
		ChainID:              big.NewInt(SepoliaChainID),
		Nonce:                7,
		MaxPriorityFeePerGas: big.NewInt(1_500_000_000),
		MaxFeePerGas:         big.NewInt(30_000_000_000),
		GasLimit:             85_000,
		To:                   "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
		Value:                big.NewInt(0),
		Data:                 dataBytes,
	}

	rawTx, txHash, err := SignEIP1559Tx(tx, testPrivKeyHex)
	if err != nil || !strings.HasPrefix(rawTx, "0x02") || len(txHash) != 66 {
		t.Fatalf("SignEIP1559Tx failed: raw=%s hash=%s err=%v", rawTx, txHash, err)
	}

	// Verify RFC6979 compact signature recovers our exact test Ethereum address.
	toBytes, _ := parseAddressBytes(tx.To)
	unsigned := append([]byte{0x02}, rlpEncodeList([][]byte{
		rlpEncodeBigInt(tx.ChainID),
		rlpEncodeUint64(tx.Nonce),
		rlpEncodeBigInt(tx.MaxPriorityFeePerGas),
		rlpEncodeBigInt(tx.MaxFeePerGas),
		rlpEncodeUint64(tx.GasLimit),
		rlpEncodeBytes(toBytes),
		rlpEncodeBigInt(tx.Value),
		rlpEncodeBytes(tx.Data),
		rlpEncodeList(nil),
	})...)
	priv, _ := parsePrivateKey(testPrivKeyHex)
	compact := ecdsa.SignCompact(priv, Keccak256(unsigned), false)
	recPub, _, err := ecdsa.RecoverCompact(compact, Keccak256(unsigned))
	if err != nil {
		t.Fatalf("RecoverCompact error = %v", err)
	}
	recAddr := "0x" + hex.EncodeToString(Keccak256(recPub.SerializeUncompressed()[1:])[12:])
	if recAddr != addr {
		t.Fatalf("recovered address %s != expected %s", recAddr, addr)
	}
}

func TestEVMOracleDryRunBroadcastAndTOCTOU(t *testing.T) {
	var blockNum atomic.Uint64
	var nonce atomic.Uint64
	var sendCount atomic.Int32
	var simulateSupported atomic.Bool
	var ethBalanceHex atomic.Value
	blockNum.Store(1000)
	nonce.Store(3)
	simulateSupported.Store(true)
	ethBalanceHex.Store("0xb1a2bc2ec50000") // 0.05 ETH

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Method string `json:"method"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "application/json")
		if req.Method == "eth_simulateV1" {
			if !simulateSupported.Load() {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"jsonrpc": "2.0", "id": 1,
					"error": map[string]any{"code": -32601, "message": "method not found"},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0", "id": 1,
				"result": []map[string]any{{
					"calls": []map[string]any{{
						"status":  "0x1",
						"gasUsed": "0xd6d8",
						"logs": []map[string]any{{
							"address": "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
							"topics":  []string{topicERC20Transfer},
							"data":    "0x01",
						}},
					}},
				}},
			})
			return
		}
		var result any
		switch req.Method {
		case "eth_chainId":
			result = "0xaa36a7"
		case "eth_blockNumber":
			result = "0x" + big.NewInt(int64(blockNum.Load())).Text(16)
		case "eth_getTransactionCount":
			result = "0x" + big.NewInt(int64(nonce.Load())).Text(16)
		case "eth_getBalance":
			result = ethBalanceHex.Load().(string)
		case "eth_call":
			result = "0x" + strings.Repeat("0", 62) + "01"
		case "eth_estimateGas":
			result = "0xd6d8"
		case "eth_maxPriorityFeePerGas":
			result = "0x59682f00"
		case "eth_gasPrice":
			result = "0x3b9aca00"
		case "eth_sendRawTransaction":
			sendCount.Add(1)
			result = "0x" + strings.Repeat("aa", 32)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": 1, "result": result})
	}))
	defer srv.Close()

	evmo, err := NewEVMOracle(EVMConfig{
		RPCURL:        srv.URL,
		ChainID:       SepoliaChainID,
		PrivateKeyHex: testPrivKeyHex,
		MaxBlockDrift: 5,
		HTTPClient:    srv.Client(),
	})
	if err != nil {
		t.Fatalf("NewEVMOracle error = %v", err)
	}

	policy := DefaultPolicyConfig()
	issuer, _ := permit.NewIssuer(permit.IssuerConfig{})
	req := ActionRequest{
		ToolName:   "erc20_transfer",
		ActionType: "evm_tx",
		Target:     "0x1111111111111111111111111111111111111111",
		Arguments: map[string]any{
			"token":  "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
			"to":     "0x1111111111111111111111111111111111111111",
			"amount": "250000000",
		},
		ChainID: SepoliaChainID,
	}
	hash, _, _ := permit.ComputeActionHash(permit.ActionPayload{
		ToolName: req.ToolName, ActionType: req.ActionType, Target: req.Target,
		Arguments: req.Arguments, ChainID: req.ChainID, PolicyVersion: policy.PolicyVersion,
	})

	// eth_simulateV1 path parses Transfer log cleanly.
	dry, err := evmo.DryRun(context.Background(), req)
	if err != nil || !dry.CallSuccess || dry.SimulationMethod != "eth_simulateV1" || len(dry.SimulatedLogs) != 1 || dry.SimulatedLogs[0].EventName != "Transfer" {
		t.Fatalf("eth_simulateV1 DryRun failed: %+v err=%v", dry, err)
	}

	// eth_call_fallback path engages seamlessly when eth_simulateV1 is unsupported.
	simulateSupported.Store(false)
	fallbackDry, err := evmo.DryRun(context.Background(), req)
	if err != nil || !fallbackDry.CallSuccess || fallbackDry.SimulationMethod != "eth_call_fallback" {
		t.Fatalf("eth_call_fallback DryRun failed: %+v err=%v", fallbackDry, err)
	}

	// Happy path broadcast with single-use permit.
	p1, _ := issuer.Mint(hash, policy.PolicyVersion, "ALLOW", time.Minute)
	bRes, err := evmo.SignAndBroadcast(context.Background(), req, dry, p1, hash, issuer, policy)
	if err != nil || !strings.HasPrefix(bRes.EtherscanURL, "https://sepolia.etherscan.io/tx/0x") || sendCount.Load() != 1 {
		t.Fatalf("SignAndBroadcast failed: %+v err=%v sends=%d", bRes, err, sendCount.Load())
	}

	// Replay fails closed.
	if _, err := evmo.SignAndBroadcast(context.Background(), req, dry, p1, hash, issuer, policy); err == nil {
		t.Fatalf("expected replayed permit to fail")
	}

	// Low gas reserve triggers ErrLowGasSimulateOnly.
	ethBalanceHex.Store("0x38d7ea4c68000") // 0.001 ETH
	pLow, _ := issuer.Mint(hash, policy.PolicyVersion, "ALLOW", time.Minute)
	if _, err := evmo.SignAndBroadcast(context.Background(), req, dry, pLow, hash, issuer, policy); err != ErrLowGasSimulateOnly {
		t.Fatalf("expected ErrLowGasSimulateOnly, got %v", err)
	}
	ethBalanceHex.Store("0xb1a2bc2ec50000")

	// Block drift TOCTOU risk mitigation fails closed.
	p2, _ := issuer.Mint(hash, policy.PolicyVersion, "ALLOW", time.Minute)
	blockNum.Store(1010)
	if _, err := evmo.SignAndBroadcast(context.Background(), req, dry, p2, hash, issuer, policy); err == nil || !strings.Contains(err.Error(), "block drift") {
		t.Fatalf("expected block drift error, got %v", err)
	}

	// Nonce drift TOCTOU risk mitigation fails closed.
	blockNum.Store(1002)
	nonce.Store(4)
	p3, _ := issuer.Mint(hash, policy.PolicyVersion, "ALLOW", time.Minute)
	if _, err := evmo.SignAndBroadcast(context.Background(), req, dry, p3, hash, issuer, policy); err == nil || !strings.Contains(err.Error(), "nonce drift") {
		t.Fatalf("expected nonce drift error, got %v", err)
	}
}

func TestLiveSepoliaReadOnlyRPC(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	evmo, err := NewEVMOracle(EVMConfig{RPCURL: DefaultSepoliaRPC, ChainID: SepoliaChainID})
	if err != nil {
		t.Fatalf("NewEVMOracle error = %v", err)
	}
	block, err := evmo.fetchUint64(ctx, "eth_blockNumber")
	if err != nil {
		t.Skipf("live Sepolia RPC unreachable in this environment: %v", err)
	}
	if block == 0 {
		t.Fatalf("expected non-zero Sepolia block number")
	}
	t.Logf("live Sepolia chain %d blockNumber=%d rpc=%s", SepoliaChainID, block, evmo.SanitizedRPCURL())
}
