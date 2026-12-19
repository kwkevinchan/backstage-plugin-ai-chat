/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Authenticated metadata bound into the JWE protected header (AAD) of a stored
 * delegation refresh token so ciphertexts cannot be swapped across rows.
 */
export type DelegationCipherHeader = {
  delegationId: string;
  chainId: string;
  ownerRef: string;
  exchangeClientId: string;
};

/** Encrypts and decrypts delegation refresh tokens at rest and hashes plans. */
export interface DelegationCrypto {
  encryptRefreshToken(
    refreshToken: string,
    header: DelegationCipherHeader,
  ): string;
  decryptRefreshToken(
    compactJwe: string,
    expected?: Partial<DelegationCipherHeader>,
  ): string;
  hashPlan(planJson: string): string;
}
