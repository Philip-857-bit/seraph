package oracle

import (
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/decred/dcrd/dcrec/secp256k1/v4"
	"github.com/decred/dcrd/dcrec/secp256k1/v4/ecdsa"
	"golang.org/x/crypto/sha3"
)

const (
	selectorBalanceOf = "70a08231"
	selectorAllowance = "dd62ed3e"
)

// EIP1559Tx represents an Ethereum dynamic-fee (type 0x02) transaction.
type EIP1559Tx struct {
	ChainID              *big.Int
	Nonce                uint64
	MaxPriorityFeePerGas *big.Int
	MaxFeePerGas         *big.Int
	GasLimit             uint64
	To                   string
	Value                *big.Int
	Data                 []byte
}

// Keccak256 computes legacy Ethereum Keccak-256 over the concatenated byte slices.
func Keccak256(data ...[]byte) []byte {
	h := sha3.NewLegacyKeccak256()
	for _, d := range data {
		_, _ = h.Write(d)
	}
	return h.Sum(nil)
}

// SepoliaEtherscanTxURL builds the Sepolia Etherscan transaction link.
func SepoliaEtherscanTxURL(txHash string) string {
	return "https://sepolia.etherscan.io/tx/" + strings.TrimSpace(txHash)
}

// EncodeERC20Transfer encodes transfer(address,uint256) calldata.
func EncodeERC20Transfer(to string, amount *big.Int) (string, error) {
	return encodeAddrUint256(selectorTransfer, to, amount)
}

// EncodeERC20Approve encodes approve(address,uint256) calldata.
func EncodeERC20Approve(spender string, amount *big.Int) (string, error) {
	return encodeAddrUint256(selectorApprove, spender, amount)
}

// EncodeERC20BalanceOf encodes balanceOf(address) calldata.
func EncodeERC20BalanceOf(owner string) (string, error) {
	addrBytes, err := parseAddressBytes(owner)
	if err != nil {
		return "", err
	}
	return "0x" + selectorBalanceOf + leftPadHex32(addrBytes), nil
}

// EncodeERC20Allowance encodes allowance(address,address) calldata.
func EncodeERC20Allowance(owner, spender string) (string, error) {
	ownerBytes, err := parseAddressBytes(owner)
	if err != nil {
		return "", err
	}
	spenderBytes, err := parseAddressBytes(spender)
	if err != nil {
		return "", err
	}
	return "0x" + selectorAllowance + leftPadHex32(ownerBytes) + leftPadHex32(spenderBytes), nil
}

// AddressFromPrivateKey derives the lowercase 0x Ethereum address for a secp256k1 private key.
func AddressFromPrivateKey(privHex string) (string, error) {
	priv, err := parsePrivateKey(privHex)
	if err != nil {
		return "", err
	}
	uncompressed := priv.PubKey().SerializeUncompressed()
	sum := Keccak256(uncompressed[1:])
	return "0x" + hex.EncodeToString(sum[12:]), nil
}

// SignEIP1559Tx RLP-encodes, signs with RFC6979 secp256k1, and returns (rawTxHex, txHash).
func SignEIP1559Tx(tx EIP1559Tx, privHex string) (string, string, error) {
	if tx.ChainID == nil || tx.ChainID.Sign() <= 0 {
		return "", "", errors.New("chain ID must be positive")
	}
	if tx.MaxPriorityFeePerGas == nil || tx.MaxFeePerGas == nil {
		return "", "", errors.New("EIP-1559 gas fee fields are required")
	}
	if tx.MaxFeePerGas.Cmp(tx.MaxPriorityFeePerGas) < 0 {
		return "", "", errors.New("maxFeePerGas must be >= maxPriorityFeePerGas")
	}
	toBytes, err := parseAddressBytes(tx.To)
	if err != nil {
		return "", "", fmt.Errorf("invalid tx.To: %w", err)
	}
	val := tx.Value
	if val == nil {
		val = big.NewInt(0)
	}

	priv, err := parsePrivateKey(privHex)
	if err != nil {
		return "", "", err
	}

	unsignedFields := [][]byte{
		rlpEncodeBigInt(tx.ChainID),
		rlpEncodeUint64(tx.Nonce),
		rlpEncodeBigInt(tx.MaxPriorityFeePerGas),
		rlpEncodeBigInt(tx.MaxFeePerGas),
		rlpEncodeUint64(tx.GasLimit),
		rlpEncodeBytes(toBytes),
		rlpEncodeBigInt(val),
		rlpEncodeBytes(tx.Data),
		rlpEncodeList(nil), // empty accessList
	}

	unsignedPayload := append([]byte{0x02}, rlpEncodeList(unsignedFields)...)
	sigHash := Keccak256(unsignedPayload)

	// isCompressedKey=false yields header byte 27 + yParity (0 or 1).
	compact := ecdsa.SignCompact(priv, sigHash, false)
	if len(compact) != 65 || (compact[0] != 27 && compact[0] != 28) {
		return "", "", fmt.Errorf("unexpected compact signature header %d", compact[0])
	}
	yParity := uint64(compact[0] - 27)
	r := new(big.Int).SetBytes(compact[1:33])
	s := new(big.Int).SetBytes(compact[33:65])

	signedFields := append(unsignedFields,
		rlpEncodeUint64(yParity),
		rlpEncodeBigInt(r),
		rlpEncodeBigInt(s),
	)
	signedPayload := append([]byte{0x02}, rlpEncodeList(signedFields)...)
	txHash := "0x" + hex.EncodeToString(Keccak256(signedPayload))
	return "0x" + hex.EncodeToString(signedPayload), txHash, nil
}

func encodeAddrUint256(selector, addr string, amount *big.Int) (string, error) {
	if amount == nil || amount.Sign() < 0 {
		return "", errors.New("amount must be non-negative")
	}
	addrBytes, err := parseAddressBytes(addr)
	if err != nil {
		return "", err
	}
	amtBytes := amount.Bytes()
	if len(amtBytes) > 32 {
		return "", errors.New("amount overflows uint256")
	}
	return "0x" + selector + leftPadHex32(addrBytes) + leftPadHex32(amtBytes), nil
}

func parsePrivateKey(privHex string) (*secp256k1.PrivateKey, error) {
	cleaned := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(privHex)), "0x")
	raw, err := hex.DecodeString(cleaned)
	if err != nil || len(raw) != 32 {
		return nil, errors.New("private key must be 32-byte hex")
	}
	priv := secp256k1.PrivKeyFromBytes(raw)
	return priv, nil
}

func parseAddressBytes(addr string) ([]byte, error) {
	a := strings.ToLower(strings.TrimSpace(addr))
	if !reHexAddress.MatchString(a) {
		return nil, fmt.Errorf("invalid Ethereum address %q", addr)
	}
	return hex.DecodeString(a[2:])
}

func leftPadHex32(b []byte) string {
	var padded [32]byte
	copy(padded[32-len(b):], b)
	return hex.EncodeToString(padded[:])
}

func rlpEncodeUint64(v uint64) []byte {
	return rlpEncodeBigInt(new(big.Int).SetUint64(v))
}

func rlpEncodeBigInt(v *big.Int) []byte {
	if v == nil || v.Sign() == 0 {
		return []byte{0x80}
	}
	return rlpEncodeBytes(v.Bytes())
}

func rlpEncodeBytes(b []byte) []byte {
	if len(b) == 1 && b[0] < 0x80 {
		return []byte{b[0]}
	}
	return append(rlpEncodeLength(len(b), 0x80), b...)
}

func rlpEncodeList(items [][]byte) []byte {
	var total int
	for _, it := range items {
		total += len(it)
	}
	body := make([]byte, 0, total)
	for _, it := range items {
		body = append(body, it...)
	}
	return append(rlpEncodeLength(len(body), 0xc0), body...)
}

func rlpEncodeLength(n int, offset byte) []byte {
	if n <= 55 {
		return []byte{offset + byte(n)}
	}
	lenBytes := big.NewInt(int64(n)).Bytes()
	out := make([]byte, 0, 1+len(lenBytes))
	out = append(out, offset+55+byte(len(lenBytes)))
	out = append(out, lenBytes...)
	return out
}
