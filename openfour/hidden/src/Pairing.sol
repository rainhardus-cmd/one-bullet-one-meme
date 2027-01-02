// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title The BN254 pairing with its full result.
/// @notice The precompile at 0x08 only says whether a product of pairings is one. Opening a sealed vote needs the
///         value itself. About 3.85 million gas.
library Pairing {
    /// @dev Optimal ate pairing. Inputs are assumed to be valid subgroup points.
    ///      The affine point (0,0) represents infinity.
    ///      Fp2 coefficients are in real, imaginary order.
    ///      The result is a true pairing. noble-curves returns this value to the power 2x(6x^2 + 3x + 1),
    ///      where x = 4965661367192848881 is the BN parameter: see lib/seal.js.
    function pairing(
        uint256 px,
        uint256 py,
        uint256 qx0,
        uint256 qx1,
        uint256 qy0,
        uint256 qy1
    ) internal view returns (uint256[12] memory f) {
        assembly ("memory-safe") {
            function prime() -> p {
                p := 21888242871839275222246405745257275088696311157297823662689037894645226208583
            }

            function subp(a, b) -> c {
                c := addmod(a, sub(prime(), b), prime())
            }

            function negp(a) -> c {
                c := mulmod(a, sub(prime(), 1), prime())
            }

            // All field operations accept aliased inputs and outputs.
            // An Fp2 occupies 64 bytes, an Fp6 192, an Fp12 384.
            function copy(dst, src, size) {
                mcopy(dst, src, size)
            }

            function zero(dst, size) {
                calldatacopy(dst, calldatasize(), size)
            }

            function one2(a) {
                mstore(a, 1)
                mstore(add(a, 32), 0)
            }

            function one12(a) {
                zero(a, 384)
                mstore(a, 1)
            }

            function add2(c, a, b) {
                let p := prime()
                mstore(c, addmod(mload(a), mload(b), p))
                mstore(
                    add(c, 32),
                    addmod(mload(add(a, 32)), mload(add(b, 32)), p)
                )
            }

            function sub2(c, a, b) {
                mstore(c, subp(mload(a), mload(b)))
                mstore(
                    add(c, 32),
                    subp(mload(add(a, 32)), mload(add(b, 32)))
                )
            }

            function neg2(c, a) {
                mstore(c, negp(mload(a)))
                mstore(add(c, 32), negp(mload(add(a, 32))))
            }

            function conj2(c, a) {
                mstore(c, mload(a))
                mstore(add(c, 32), negp(mload(add(a, 32))))
            }

            function scale2(c, a, k) {
                let p := prime()
                mstore(c, mulmod(mload(a), k, p))
                mstore(add(c, 32), mulmod(mload(add(a, 32)), k, p))
            }

            function mul2(c, a, b) {
                let p := prime()
                let ar := mload(a)
                let ai := mload(add(a, 32))
                let br := mload(b)
                let bi := mload(add(b, 32))
                let ac := mulmod(ar, br, p)
                let bd := mulmod(ai, bi, p)

                // Both unreduced sums are strictly below 2p.
                let cross := mulmod(add(ar, ai), add(br, bi), p)
                mstore(c, addmod(ac, sub(p, bd), p))
                mstore(
                    add(c, 32),
                    addmod(cross, sub(add(p, p), add(ac, bd)), p)
                )
            }

            function sq2(c, a) {
                let p := prime()
                let ar := mload(a)
                let ai := mload(add(a, 32))
                mstore(c, mulmod(add(ar, ai), sub(add(ar, p), ai), p))
                mstore(add(c, 32), mulmod(add(ar, ar), ai, p))
            }

            // Multiplication by xi = 9 + u.
            function xi2(c, a) {
                let p := prime()
                let ar := mload(a)
                let ai := mload(add(a, 32))
                mstore(c, addmod(mulmod(ar, 9, p), sub(p, ai), p))
                mstore(add(c, 32), addmod(mulmod(ai, 9, p), ar, p))
            }

            function pow2(c, a, exponent, s) {
                copy(s, a, 64)
                one2(c)
                for { } exponent { exponent := shr(1, exponent) } {
                    if and(exponent, 1) {
                        mul2(c, c, s)
                    }
                    sq2(s, s)
                }
            }

            // Exactly one call to the modular exponentiation precompile.
            function inv2(c, a, s) {
                let p := prime()
                let ar := mload(a)
                let ai := mload(add(a, 32))
                let denominator := addmod(
                    mulmod(ar, ar, p),
                    mulmod(ai, ai, p),
                    p
                )
                if iszero(denominator) {
                    revert(0, 0)
                }
                mstore(s, 32)
                mstore(add(s, 32), 32)
                mstore(add(s, 64), 32)
                mstore(add(s, 96), denominator)
                mstore(add(s, 128), sub(p, 2))
                mstore(add(s, 160), p)
                if iszero(staticcall(gas(), 5, s, 192, s, 32)) {
                    revert(0, 0)
                }
                if iszero(eq(returndatasize(), 32)) {
                    revert(0, 0)
                }
                let inverse := mload(s)
                mstore(c, mulmod(ar, inverse, p))
                mstore(add(c, 32), mulmod(sub(p, ai), inverse, p))
            }

            function add6(c, a, b) {
                add2(c, a, b)
                add2(add(c, 64), add(a, 64), add(b, 64))
                add2(add(c, 128), add(a, 128), add(b, 128))
            }

            function sub6(c, a, b) {
                sub2(c, a, b)
                sub2(add(c, 64), add(a, 64), add(b, 64))
                sub2(add(c, 128), add(a, 128), add(b, 128))
            }

            function neg6(c, a) {
                neg2(c, a)
                neg2(add(c, 64), add(a, 64))
                neg2(add(c, 128), add(a, 128))
            }

            // Multiplication by v in Fp6.
            function v6(c, a, s) {
                xi2(s, add(a, 128))
                copy(add(c, 128), add(a, 64), 64)
                copy(add(c, 64), a, 64)
                copy(c, s, 64)
            }

            // Six Fp2 multiplications using Karatsuba.
            // Scratch requirement: 512 bytes.
            function mul6(c, a, b, s) {
                mul2(s, a, b)
                mul2(add(s, 64), add(a, 64), add(b, 64))
                mul2(add(s, 128), add(a, 128), add(b, 128))

                let t := add(s, 192)
                let u := add(s, 256)
                let out := add(s, 320)

                add2(t, add(a, 64), add(a, 128))
                add2(u, add(b, 64), add(b, 128))
                mul2(t, t, u)
                sub2(t, t, add(s, 64))
                sub2(t, t, add(s, 128))
                xi2(t, t)
                add2(out, s, t)

                add2(t, a, add(a, 64))
                add2(u, b, add(b, 64))
                mul2(t, t, u)
                sub2(t, t, s)
                sub2(t, t, add(s, 64))
                xi2(u, add(s, 128))
                add2(add(out, 64), t, u)

                add2(t, a, add(a, 128))
                add2(u, b, add(b, 128))
                mul2(t, t, u)
                sub2(t, t, s)
                sub2(t, t, add(s, 128))
                add2(add(out, 128), t, add(s, 64))

                copy(c, out, 192)
            }

            // Squaring in Fp6.
            // Scratch requirement: 512 bytes.
            function sq6(c, a, s) {
                let t0 := s
                let t1 := add(s, 64)
                let t2 := add(s, 128)
                let t3 := add(s, 192)
                let t4 := add(s, 256)
                let out := add(s, 320)

                sq2(t0, a)
                mul2(t1, a, add(a, 64))
                add2(t1, t1, t1)

                sub2(t2, a, add(a, 64))
                add2(t2, t2, add(a, 128))
                sq2(t2, t2)

                mul2(t3, add(a, 64), add(a, 128))
                add2(t3, t3, t3)
                sq2(t4, add(a, 128))

                xi2(out, t3)
                add2(out, out, t0)

                xi2(add(out, 64), t4)
                add2(add(out, 64), add(out, 64), t1)

                add2(t2, t2, t1)
                add2(t2, t2, t3)
                sub2(t2, t2, t0)
                sub2(add(out, 128), t2, t4)

                copy(c, out, 192)
            }

            // Inverse via the cubic adjugate and an Fp2 norm.
            // Scratch requirement: 576 bytes.
            function inv6(c, a, s) {
                let t0 := s
                let t1 := add(s, 64)
                let t2 := add(s, 128)
                let t := add(s, 192)
                let u := add(s, 256)
                let norm := add(s, 320)

                sq2(t0, a)
                mul2(t, add(a, 64), add(a, 128))
                xi2(t, t)
                sub2(t0, t0, t)

                sq2(t1, add(a, 128))
                xi2(t1, t1)
                mul2(t, a, add(a, 64))
                sub2(t1, t1, t)

                sq2(t2, add(a, 64))
                mul2(t, a, add(a, 128))
                sub2(t2, t2, t)

                mul2(norm, a, t0)
                mul2(t, add(a, 128), t1)
                mul2(u, add(a, 64), t2)
                add2(t, t, u)
                xi2(t, t)
                add2(norm, norm, t)

                inv2(norm, norm, add(s, 384))

                mul2(c, t0, norm)
                mul2(add(c, 64), t1, norm)
                mul2(add(c, 128), t2, norm)
            }

            // Fp6 multiplication by b0 + b1*v.
            // Scratch requirement: 448 bytes.
            function mul6by01(c, a, b0, b1, s) {
                let t0 := s
                let t1 := add(s, 64)
                let t := add(s, 128)
                let u := add(s, 192)
                let out := add(s, 256)

                mul2(t0, a, b0)
                mul2(t1, add(a, 64), b1)

                mul2(t, add(a, 128), b1)
                xi2(t, t)
                add2(out, t0, t)

                add2(t, a, add(a, 64))
                add2(u, b0, b1)
                mul2(t, t, u)
                sub2(t, t, t0)
                sub2(add(out, 64), t, t1)

                mul2(t, add(a, 128), b0)
                add2(add(out, 128), t, t1)

                copy(c, out, 192)
            }

            function conj12(c, a) {
                copy(c, a, 192)
                neg6(add(c, 192), add(a, 192))
            }

            // Fp12 multiplication using three Fp6 multiplications.
            // Scratch requirement: 1280 bytes.
            function mul12(c, a, b, s) {
                let aa := s
                let bb := add(s, 192)
                let ab := add(s, 384)
                let t := add(s, 576)
                let work := add(s, 768)

                mul6(aa, a, b, work)
                mul6(bb, add(a, 192), add(b, 192), work)

                add6(ab, a, add(a, 192))
                add6(t, b, add(b, 192))
                mul6(ab, ab, t, work)
                sub6(ab, ab, aa)
                sub6(ab, ab, bb)

                v6(t, bb, work)
                add6(c, aa, t)
                copy(add(c, 192), ab, 192)
            }

            // Complex squaring, with two Fp6 multiplications.
            // Scratch requirement: 1280 bytes.
            function sq12(c, a, s) {
                let ab := s
                let t := add(s, 192)
                let u := add(s, 384)
                let va := add(s, 576)
                let work := add(s, 768)

                mul6(ab, a, add(a, 192), work)
                add6(t, a, add(a, 192))
                v6(va, add(a, 192), work)
                add6(u, a, va)
                mul6(t, t, u, work)

                v6(va, ab, work)
                sub6(t, t, ab)
                sub6(c, t, va)
                add6(add(c, 192), ab, ab)
            }

            // (a + b*w)^-1 = (a - b*w)/(a^2 - v*b^2).
            // Scratch requirement: 1344 bytes.
            function inv12(c, a, s) {
                let norm := s
                let t := add(s, 192)
                let left := add(s, 384)
                let right := add(s, 576)
                let work := add(s, 768)

                sq6(norm, a, work)
                sq6(t, add(a, 192), work)
                v6(t, t, work)
                sub6(norm, norm, t)
                inv6(norm, norm, work)

                mul6(left, a, norm, work)
                mul6(right, add(a, 192), norm, work)
                copy(c, left, 192)
                neg6(add(c, 192), right)
            }

            // Multiply by l0 + l3*w + l4*v*w.
            // The three consecutive Fp2 elements at line hold l0,l3,l4.
            // Scratch requirement: 1280 bytes.
            function mulLine(a, line, s) {
                let aa := s
                let bb := add(s, 192)
                let ab := add(s, 384)
                let t := add(s, 576)
                let work := add(s, 768)

                mul2(aa, a, line)
                mul2(add(aa, 64), add(a, 64), line)
                mul2(add(aa, 128), add(a, 128), line)

                mul6by01(
                    bb,
                    add(a, 192),
                    add(line, 64),
                    add(line, 128),
                    work
                )

                add6(ab, a, add(a, 192))
                add2(t, line, add(line, 64))
                mul6by01(ab, ab, t, add(line, 128), work)
                sub6(ab, ab, aa)
                sub6(ab, ab, bb)

                v6(t, bb, work)
                add6(a, aa, t)
                copy(add(a, 192), ab, 192)
            }

            // Table[k] = xi^(k*(p-1)/6), for k = 0,...,5.
            // Since w^6 = xi, w^p = w*Table[1].
            function initFrobenius(table, s) {
                one2(table)
                mstore(add(table, 64), 9)
                mstore(add(table, 96), 1)
                pow2(
                    add(table, 64),
                    add(table, 64),
                    div(sub(prime(), 1), 6),
                    s
                )
                for { let i := 2 } lt(i, 6) { i := add(i, 1) } {
                    let dst := add(table, shl(6, i))
                    mul2(dst, sub(dst, 64), add(table, 64))
                }
            }

            function frobCoefficient(c, a, k) {
                conj2(c, a)
                mul2(c, c, k)
            }

            // Tower order corresponds to w powers 0,2,4,1,3,5.
            function frob12(c, a, table) {
                conj2(c, a)
                frobCoefficient(add(c, 64), add(a, 64), add(table, 128))
                frobCoefficient(add(c, 128), add(a, 128), add(table, 256))
                frobCoefficient(add(c, 192), add(a, 192), add(table, 64))
                frobCoefficient(add(c, 256), add(a, 256), add(table, 192))
                frobCoefficient(add(c, 320), add(a, 320), add(table, 320))
            }

            function frob2x12(c, a, table) {
                frob12(c, a, table)
                frob12(c, c, table)
            }

            // Transport Frobenius through the D-twist embedding
            // (x,y) -> (x*w^2,y*w^3).
            function frobQ(c, q, table) {
                frobCoefficient(c, q, add(table, 128))
                frobCoefficient(add(c, 64), add(q, 64), add(table, 192))
            }

            // Homogeneous coordinates x = X/Z, y = Y/Z.
            //
            // For a slope n/d, the evaluated line is
            // d*Z*py - n*Z*px*w + (n*X-d*Y)*w^3.
            // Its omitted Fp2 scale and vertical denominator vanish
            // under the final exponentiation.
            function makeLine(line, r, n, d, point, s) {
                mul2(line, d, add(r, 128))
                scale2(line, line, mload(add(point, 32)))

                mul2(add(line, 64), n, add(r, 128))
                scale2(add(line, 64), add(line, 64), mload(point))
                neg2(add(line, 64), add(line, 64))

                mul2(add(line, 128), n, r)
                mul2(s, d, add(r, 64))
                sub2(add(line, 128), add(line, 128), s)
            }

            // H = n^2*Z - d^2*(X + xOther*Z).
            // X' = d*H
            // Y' = n*(d^2*X - H) - d^3*Y
            // Z' = d^3*Z
            //
            // sumX contains X + xOther*Z, or 2X for doubling.
            function updatePoint(r, n, d, sumX, s) {
                let d2 := s
                let d3 := add(s, 64)
                let h := add(s, 128)
                let t := add(s, 192)
                let y := add(s, 256)

                sq2(d2, d)
                mul2(d3, d2, d)
                sq2(h, n)
                mul2(h, h, add(r, 128))
                mul2(t, d2, sumX)
                sub2(h, h, t)

                mul2(y, d2, r)
                sub2(y, y, h)
                mul2(y, y, n)
                mul2(t, d3, add(r, 64))
                sub2(y, y, t)

                mul2(r, d, h)
                copy(add(r, 64), y, 64)
                mul2(add(r, 128), d3, add(r, 128))
            }

            function doubleStep(r, line, point, s) {
                let n := s
                let d := add(s, 64)
                let sumX := add(s, 128)
                let work := add(s, 192)

                sq2(n, r)
                scale2(n, n, 3)

                mul2(d, add(r, 64), add(r, 128))
                add2(d, d, d)

                add2(sumX, r, r)
                makeLine(line, r, n, d, point, work)
                updatePoint(r, n, d, sumX, work)
            }

            function additionStep(r, q, line, point, s) {
                let n := s
                let d := add(s, 64)
                let sumX := add(s, 128)
                let work := add(s, 192)

                mul2(n, add(q, 64), add(r, 128))
                sub2(n, n, add(r, 64))

                mul2(d, q, add(r, 128))
                add2(sumX, d, r)
                sub2(d, d, r)

                makeLine(line, r, n, d, point, work)
                updatePoint(r, n, d, sumX, work)
            }

            // Granger-Scott Fp4 square in Fp2[t]/(t^2-xi).
            // The output is a consecutive pair of Fp2 elements.
            function sq4(out, a, b, s) {
                sq2(out, a)
                sq2(s, b)
                xi2(s, s)
                add2(out, out, s)
                mul2(add(out, 64), a, b)
                add2(add(out, 64), add(out, 64), add(out, 64))
            }

            function threeMinusTwo(c, a, b, s) {
                sub2(s, a, b)
                add2(s, s, s)
                add2(c, s, a)
            }

            function threePlusTwo(c, a, b, s) {
                add2(s, a, b)
                add2(s, s, s)
                add2(c, s, a)
            }

            // Granger-Scott cyclotomic squaring.
            // Pair ordering:
            // (z0,z1) = (a.c0.c0,a.c1.c1)
            // (z2,z3) = (a.c1.c0,a.c0.c2)
            // (z4,z5) = (a.c0.c1,a.c1.c2)
            // Scratch requirement: 448 bytes.
            function cycloSquare(c, a, s) {
                let t := add(s, 384)

                sq4(s, a, add(a, 256), t)
                sq4(add(s, 128), add(a, 192), add(a, 128), t)
                sq4(add(s, 256), add(a, 64), add(a, 320), t)

                threeMinusTwo(c, s, a, t)
                threePlusTwo(add(c, 256), add(s, 64), add(a, 256), t)

                xi2(add(s, 320), add(s, 320))
                threePlusTwo(add(c, 192), add(s, 320), add(a, 192), t)
                threeMinusTwo(add(c, 128), add(s, 256), add(a, 128), t)

                threeMinusTwo(add(c, 64), add(s, 128), add(a, 64), t)
                threePlusTwo(add(c, 320), add(s, 192), add(a, 320), t)
            }

            // Positive BN parameter x = 4965661367192848881.
            // Left-to-right signed NAF using the bits of 3x and x.
            // The leading nonzero digit is +1 at position 62.
            // Scratch requirement: 2048 bytes.
            function expByX(c, a, s) {
                let x := 4965661367192848881
                let triple := mul(x, 3)
                let base := s
                let inverse := add(s, 384)
                let work := add(s, 768)

                copy(base, a, 384)
                conj12(inverse, a)
                copy(c, base, 384)

                for { let i := 62 } i { i := sub(i, 1) } {
                    cycloSquare(c, c, work)
                    let bit3 := and(shr(i, triple), 1)
                    let bit1 := and(shr(i, x), 1)
                    if xor(bit3, bit1) {
                        switch bit3
                        case 1 {
                            mul12(c, c, base, work)
                        }
                        default {
                            mul12(c, c, inverse, work)
                        }
                    }
                }
            }

            // Hard exponent H = (p^4-p^2+1)/r.
            //
            // H = p^3 + p^2 + p - 2
            //   + 6*x^2*p^2 - 12*x*p - 18*x^2*p
            //   - 36*x^3*p - 18*x - 30*x^2 - 36*x^3.
            //
            // Conjugation is inversion after the easy exponent.
            // Scratch requirement: 6656 bytes.
            function hardExponent(a, table, s) {
                let fu := s
                let fu2 := add(s, 384)
                let fu3 := add(s, 768)
                let y0 := add(s, 1152)
                let y1 := add(s, 1536)
                let y2 := add(s, 1920)
                let y3 := add(s, 2304)
                let y4 := add(s, 2688)
                let y5 := add(s, 3072)
                let y6 := add(s, 3456)
                let t0 := add(s, 3840)
                let t1 := add(s, 4224)
                let work := add(s, 4608)

                expByX(fu, a, work)
                expByX(fu2, fu, work)
                expByX(fu3, fu2, work)

                // y0 = a^(p + p^2 + p^3).
                frob12(t0, a, table)
                frob12(t1, t0, table)
                mul12(y0, t0, t1, work)
                frob12(t0, t1, table)
                mul12(y0, y0, t0, work)

                // y1 = a^-1.
                conj12(y1, a)

                // y2 = a^(x^2*p^2).
                frob2x12(y2, fu2, table)

                // y3 = a^(-x*p).
                frob12(y3, fu, table)
                conj12(y3, y3)

                // y4 = a^(-x-x^2*p).
                frob12(y4, fu2, table)
                mul12(y4, y4, fu, work)
                conj12(y4, y4)

                // y5 = a^(-x^2).
                conj12(y5, fu2)

                // y6 = a^(-x^3-x^3*p).
                frob12(y6, fu3, table)
                mul12(y6, y6, fu3, work)
                conj12(y6, y6)

                // Result = y0*y1^2*y2^6*y3^12*y4^18*y5^30*y6^36.
                cycloSquare(t0, y6, work)
                mul12(t0, t0, y4, work)
                mul12(t0, t0, y5, work)

                mul12(t1, y3, y5, work)
                mul12(t1, t1, t0, work)
                mul12(t0, t0, y2, work)

                cycloSquare(t1, t1, work)
                mul12(t1, t1, t0, work)
                cycloSquare(t1, t1, work)

                mul12(t0, t1, y1, work)
                mul12(t1, t1, y0, work)

                cycloSquare(t0, t0, work)
                mul12(a, t0, t1, work)
            }

            function finalExponent(a, table, s) {
                let inverse := s
                let t := add(s, 384)
                let work := add(s, 768)

                // Easy exponent (p^6 - 1)(p^2 + 1).
                inv12(inverse, a, work)
                conj12(t, a)
                mul12(a, t, inverse, work)
                frob2x12(t, a, table)
                mul12(a, a, t, work)

                hardExponent(a, table, s)
            }

            function miller(a, point, q, table, s) {
                let r := s
                let minusQ := add(s, 192)
                let line := add(s, 320)
                let q1 := add(s, 512)
                let minusQ2 := add(s, 640)
                let work := add(s, 768)

                copy(r, q, 128)
                one2(add(r, 128))

                copy(minusQ, q, 64)
                neg2(add(minusQ, 64), add(q, 64))

                one12(a)

                // k = 6*x + 2.
                // NAF digit j = bit(j+1,3k) - bit(j+1,k).
                // The leading digit at position 65 initializes R = Q.
                let k := 29793968203157093288
                let triple := mul(k, 3)

                for { let i := 65 } i { i := sub(i, 1) } {
                    sq12(a, a, work)
                    doubleStep(r, line, point, work)
                    mulLine(a, line, work)

                    let bit3 := and(shr(i, triple), 1)
                    let bit1 := and(shr(i, k), 1)
                    if xor(bit3, bit1) {
                        switch bit3
                        case 1 {
                            additionStep(r, q, line, point, work)
                        }
                        default {
                            additionStep(r, minusQ, line, point, work)
                        }
                        mulLine(a, line, work)
                    }
                }

                // Optimal ate Frobenius correction:
                // l_[k]Q,pi(Q) * l_[k]Q+pi(Q),-pi^2(Q).
                frobQ(q1, q, table)
                frobQ(minusQ2, q1, table)
                neg2(add(minusQ2, 64), add(minusQ2, 64))

                additionStep(r, q1, line, point, work)
                mulLine(a, line, work)

                additionStep(r, minusQ2, line, point, work)
                mulLine(a, line, work)
            }

            let p := prime()
            let arena := mload(0x40)
            mstore(0x40, add(arena, 7232))

            let point := arena
            let q := add(arena, 64)
            let table := add(arena, 192)
            let scratch := add(arena, 576)

            mstore(point, mod(px, p))
            mstore(add(point, 32), mod(py, p))
            mstore(q, mod(qx0, p))
            mstore(add(q, 32), mod(qx1, p))
            mstore(add(q, 64), mod(qy0, p))
            mstore(add(q, 96), mod(qy1, p))

            let infinityP := iszero(or(mload(point), mload(add(point, 32))))
            let infinityQ := iszero(
                or(
                    or(mload(q), mload(add(q, 32))),
                    or(mload(add(q, 64)), mload(add(q, 96)))
                )
            )

            switch or(infinityP, infinityQ)
            case 1 {
                one12(f)
            }
            default {
                initFrobenius(table, scratch)
                miller(f, point, q, table, scratch)
                finalExponent(f, table, scratch)
            }
        }
    }
}
