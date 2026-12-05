/**
 * The code an audience types to join a show. The pattern is the contract's
 * (JOIN_CODE_PATTERN), so a change of the code's length there reaches the
 * input here without an edit.
 */
import { JOIN_CODE_PATTERN } from '@weldsuite/app-api-client/schemas/presentations'

/** How many digits the pattern asks for (`{8}`); 8 when the pattern has no fixed count. */
export const JOIN_CODE_LENGTH: number = Number(/\{(\d+)\}/.exec(JOIN_CODE_PATTERN.source)?.[1] ?? 8)

/** What was typed or pasted, reduced to digits (spaces and dashes in a copied code are dropped) and cut to the code's length. */
export function normalizeJoinCode(input: string): string {
  return input.replace(/\D/g, '').slice(0, JOIN_CODE_LENGTH)
}

export function isJoinCode(value: string): boolean {
  return JOIN_CODE_PATTERN.test(value)
}
