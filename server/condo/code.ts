import { randomInt } from 'node:crypto';
import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH } from '../../shared/condo.ts';

/** Código de convite com sorteio criptográfico, uniforme no alfabeto sem caracteres ambíguos. */
export function generateInviteCode(random: (max: number) => number = randomInt) {
  let code = '';
  for (let index = 0; index < INVITE_CODE_LENGTH; index++) code += INVITE_CODE_ALPHABET[random(INVITE_CODE_ALPHABET.length)];
  return code;
}
