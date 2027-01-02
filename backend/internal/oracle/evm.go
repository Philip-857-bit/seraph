package oracle

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Philip-857-bit/seraph/backend/internal/permit"
)

const (
	// DefaultSepoliaRPC is used when RPC_URL is unset.
	DefaultSepoliaRPC = "https://ethereum-sepolia-rpc.publicnode.com"
	// DefaultMaxBlockDrift bounds block drift for TOCTOU risk mitigation between dry-run and broadcast.
	DefaultMaxBlockDrift uint64 = 12
)

var (
	// MinGasReserveWei is the minimum Sepolia ETH reserve (0.005 ETH) required before live signing.
	MinGasReserveWei = big.NewInt(5_000_000_000_000_000)
	// ErrLowGasSimulateOnly indicates the server-side wallet gas reserve is below MinGasReserveWei.
	ErrLowGasSimulateOnly = errors.New("simulate-only mode active (testnet gas reserve low)")
)

// SimulatedLog holds decoded metadata for a single log emitted during eth_simulateV1.
type SimulatedLog struct {
	Address   string   `json:"address"`
	Topics    []string `json:"topics,omitempty"`
	Data      string   `json:"data,omitempty"`
	EventName string   `json:"event_name"`
}

// EVMConfig configures the live Ethereum Sepolia oracle and server-side signer.
type EVMConfig struct {
	RPCURL        string
	ChainID       int64
	PrivateKeyHex string // Kept strictly in server memory; never returned to agents or JSON.
	MaxBlockDrift uint64
	HTTPClient    *http.Client
}

// EVMDryRunResult holds live Sepolia eth_simulateV1 (or eth_call fallback) simulation and block/nonce bindings.
type EVMDryRunResult struct {
	ChainID          int64          `json:"chain_id"`
	BlockNumber      uint64         `json:"block_number"`
	PendingNonce     uint64         `json:"pending_nonce"`
	FromAddress      string         `json:"from_address,omitempty"`
	TokenAddress     string         `json:"token_address"`
	TargetAddress    string         `json:"target_address"`
	CalldataHex      string         `json:"calldata_hex"`
	SenderBalance    string         `json:"sender_balance,omitempty"`
	CurrentAllowance string         `json:"current_allowance,omitempty"`
	SimulationMethod string         `json:"simulation_method,omitempty"`
	SimulatedLogs    []SimulatedLog `json:"simulated_logs,omitempty"`
	CallSuccess      bool           `json:"call_success"`
	RevertReason     string         `json:"revert_reason,omitempty"`
	EstimatedGas     uint64         `json:"estimated_gas"`
	MaxFeePerGas     string         `json:"max_fee_per_gas"`
	MaxPriorityFee   string         `json:"max_priority_fee_per_gas"`
	LatencyMs        int64          `json:"latency_ms"`
}

// BroadcastResult holds the immediate pending Sepolia transaction response.
type BroadcastResult struct {
	TxHash              string `json:"tx_hash"`
	EtherscanURL        string `json:"etherscan_url"`
	Status              string `json:"status"`
	ChainID             int64  `json:"chain_id"`
	Nonce               uint64 `json:"nonce"`
	BlockBound          uint64 `json:"block_bound"`
	PreBroadcastRecheck bool   `json:"pre_broadcast_recheck_ok"`
	PermitID            string `json:"permit_id"`
	LatencyMs           int64  `json:"latency_ms"`
}

// EVMOracle runs live Sepolia simulations, TOCTOU risk mitigation checks, and permit-gated signing.
type EVMOracle struct {
	rpcURL        string
	chainID       int64
	privKeyHex    string
	fromAddr      string
	maxBlockDrift uint64
	client        *http.Client
}

// NewEVMOracle constructs a Sepolia EVMOracle from environment-driven config.
func NewEVMOracle(cfg EVMConfig) (*EVMOracle, error) {
	rpcURL := strings.TrimSpace(cfg.RPCURL)
	if rpcURL == "" {
		rpcURL = DefaultSepoliaRPC
	}
	chainID := cfg.ChainID
	if chainID == 0 {
		chainID = SepoliaChainID
	}
	drift := cfg.MaxBlockDrift
	if drift == 0 {
		drift = DefaultMaxBlockDrift
	}
	hc := cfg.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: 12 * time.Second}
	}

	var fromAddr string
	priv := strings.TrimSpace(cfg.PrivateKeyHex)
	if priv != "" {
		addr, err := AddressFromPrivateKey(priv)
		if err != nil {
			return nil, fmt.Errorf("invalid Sepolia signer key: %w", err)
		}
		fromAddr = addr
	}

	return &EVMOracle{
		rpcURL:        rpcURL,
		chainID:       chainID,
		privKeyHex:    priv,
		fromAddr:      fromAddr,
		maxBlockDrift: drift,
		client:        hc,
	}, nil
}

// SignerReady reports whether server-side tx signing custody is configured.
func (o *EVMOracle) SignerReady() bool { return o.privKeyHex != "" }

// FromAddress returns the public wallet address of the server-side signer, if configured.
func (o *EVMOracle) FromAddress() string { return o.fromAddr }

// ChainID returns the configured EVM chain ID.
func (o *EVMOracle) ChainID() int64 { return o.chainID }

// SanitizedRPCURL strips paths and query strings (potential RPC API keys) for safe display.
func (o *EVMOracle) SanitizedRPCURL() string {
	u, err := url.Parse(o.rpcURL)
	if err != nil || u.Host == "" {
		return "configured"
	}
	return u.Scheme + "://" + u.Host
}

// DryRun simulates an ERC-20 call against live Sepolia state via eth_simulateV1,
// falling back automatically to eth_call when eth_simulateV1 is unsupported.
func (o *EVMOracle) DryRun(ctx context.Context, req ActionRequest) (EVMDryRunResult, error) {
	start := time.Now()
	res := EVMDryRunResult{ChainID: o.chainID, FromAddress: o.fromAddr}

	chainID, err := o.fetchUint64(ctx, "eth_chainId")
	if err != nil {
		return res, fmt.Errorf("eth_chainId failed: %w", err)
	}
	if int64(chainID) != o.chainID {
		return res, fmt.Errorf("RPC chain ID %d does not match expected %d", chainID, o.chainID)
	}

	blockNum, err := o.fetchUint64(ctx, "eth_blockNumber")
	if err != nil {
		return res, fmt.Errorf("eth_blockNumber failed: %w", err)
	}
	res.BlockNumber = blockNum

	if o.fromAddr != "" {
		nonce, err := o.fetchNonce(ctx, o.fromAddr)
		if err != nil {
			return res, fmt.Errorf("eth_getTransactionCount failed: %w", err)
		}
		res.PendingNonce = nonce
	}

	token, target, calldata, err := buildERC20ActionCall(req)
	if err != nil {
		return res, err
	}
	res.TokenAddress, res.TargetAddress, res.CalldataHex = token, target, calldata

	from := o.fromAddr
	if from == "" {
		from = "0x000000000000000000000000000000000000dead"
	} else {
		o.populateTokenState(ctx, &res, from, token, target, req.ToolName)
	}

	callObj := map[string]string{"from": from, "to": token, "data": calldata}
	if ok, rev, simGas, logs, supported := o.trySimulateV1(ctx, callObj); supported {
		res.SimulationMethod = "eth_simulateV1"
		res.CallSuccess = ok
		res.RevertReason = rev
		res.SimulatedLogs = logs
		if ok && simGas > 0 {
			res.EstimatedGas = simGas
		} else {
			res.EstimatedGas = o.estimateGasOrDefault(ctx, callObj)
		}
	} else {
		res.SimulationMethod = "eth_call_fallback"
		if _, err := o.rpcCall(ctx, "eth_call", []any{callObj, fmt.Sprintf("0x%x", blockNum)}); err != nil {
			res.CallSuccess = false
			res.RevertReason = err.Error()
		} else {
			res.CallSuccess = true
		}
		res.EstimatedGas = o.estimateGasOrDefault(ctx, callObj)
	}

	maxFee, prioFee := o.suggestFees(ctx)
	res.MaxFeePerGas, res.MaxPriorityFee = maxFee.String(), prioFee.String()
	res.LatencyMs = time.Since(start).Milliseconds()
	return res, nil
}

// SignAndBroadcast enforces single-use permit consumption, deterministic floor re-check,
// low-gas reserve check, fresh Sepolia TOCTOU risk mitigation checks, EIP-1559 signing, and broadcast.
func (o *EVMOracle) SignAndBroadcast(
	ctx context.Context,
	req ActionRequest,
	dryRun EVMDryRunResult,
	p *permit.ExecutionPermit,
	expectedActionHash string,
	issuer *permit.Issuer,
	policy PolicyConfig,
) (BroadcastResult, error) {
	start := time.Now()
	var out BroadcastResult

	if !o.SignerReady() {
		return out, errors.New("server-side SEPOLIA_WALLET_PRIVATE_KEY is not configured")
	}
	if err := issuer.VerifyAndConsumeContext(ctx, p, expectedActionHash, policy.PolicyVersion); err != nil {
		return out, fmt.Errorf("permit rejected: %w", err)
	}
	if det := EvaluateDeterministic(req, policy); det.HardBlock {
		return out, fmt.Errorf("pre-broadcast deterministic block (%s): %s", det.ViolatedRule, strings.Join(det.Reasons, "; "))
	}

	ethBal, err := o.fetchBalance(ctx, o.fromAddr)
	if err != nil {
		return out, fmt.Errorf("pre-broadcast eth_getBalance failed: %w", err)
	}
	if ethBal.Cmp(MinGasReserveWei) < 0 {
		return out, ErrLowGasSimulateOnly
	}

	// Fresh pre-broadcast TOCTOU risk mitigation checks.
	curBlock, err := o.fetchUint64(ctx, "eth_blockNumber")
	if err != nil {
		return out, fmt.Errorf("pre-broadcast eth_blockNumber failed: %w", err)
	}
	if curBlock > dryRun.BlockNumber && curBlock-dryRun.BlockNumber > o.maxBlockDrift {
		return out, fmt.Errorf("TOCTOU risk mitigation: block drift exceeded (%d > %d)", curBlock-dryRun.BlockNumber, o.maxBlockDrift)
	}
	curNonce, err := o.fetchNonce(ctx, o.fromAddr)
	if err != nil {
		return out, fmt.Errorf("pre-broadcast nonce check failed: %w", err)
	}
	if curNonce != dryRun.PendingNonce {
		return out, fmt.Errorf("TOCTOU risk mitigation: nonce drift detected (dry-run=%d current=%d)", dryRun.PendingNonce, curNonce)
	}

	callObj := map[string]string{"from": o.fromAddr, "to": dryRun.TokenAddress, "data": dryRun.CalldataHex}
	if _, err := o.rpcCall(ctx, "eth_call", []any{callObj, "latest"}); err != nil {
		return out, fmt.Errorf("pre-broadcast eth_call reverted: %w", err)
	}

	dataBytes, err := hex.DecodeString(strings.TrimPrefix(dryRun.CalldataHex, "0x"))
	if err != nil {
		return out, fmt.Errorf("decode calldata hex: %w", err)
	}
	maxFee, ok1 := new(big.Int).SetString(dryRun.MaxFeePerGas, 10)
	prioFee, ok2 := new(big.Int).SetString(dryRun.MaxPriorityFee, 10)
	if !ok1 || !ok2 {
		maxFee, prioFee = o.suggestFees(ctx)
	}
	gasLimit := dryRun.EstimatedGas
	if gasLimit == 0 {
		gasLimit = 100_000
	} else {
		gasLimit = gasLimit + gasLimit/5 // +20% safety buffer
	}

	rawTx, txHash, err := SignEIP1559Tx(EIP1559Tx{
		ChainID:              big.NewInt(o.chainID),
		Nonce:                curNonce,
		MaxPriorityFeePerGas: prioFee,
		MaxFeePerGas:         maxFee,
		GasLimit:             gasLimit,
		To:                   dryRun.TokenAddress,
		Value:                big.NewInt(0),
		Data:                 dataBytes,
	}, o.privKeyHex)
	if err != nil {
		return out, fmt.Errorf("sign EIP-1559 tx: %w", err)
	}

	rawRes, err := o.rpcCall(ctx, "eth_sendRawTransaction", []any{rawTx})
	if err != nil {
		return out, fmt.Errorf("eth_sendRawTransaction failed: %w", err)
	}
	var broadcastHash string
	if err := json.Unmarshal(rawRes, &broadcastHash); err == nil && strings.HasPrefix(broadcastHash, "0x") {
		txHash = broadcastHash
	}

	return BroadcastResult{
		TxHash:              txHash,
		EtherscanURL:        SepoliaEtherscanTxURL(txHash),
		Status:              "pending",
		ChainID:             o.chainID,
		Nonce:               curNonce,
		BlockBound:          curBlock,
		PreBroadcastRecheck: true,
		PermitID:            p.PermitID,
		LatencyMs:           time.Since(start).Milliseconds(),
	}, nil
}
