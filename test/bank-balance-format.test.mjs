import test from 'node:test';
import assert from 'node:assert/strict';
import {formatBankBalance} from '../front/src/lib/bankBalance.ts';

test('bank balance display preserves decimals without rounding through Number', () => {
  assert.equal(formatBankBalance('0'), '0');
  assert.equal(formatBankBalance('18051.5000'), '18,051.5');
  assert.equal(formatBankBalance('-1234.25'), '-1,234.25');
  assert.equal(formatBankBalance('123456789012345678901.12345'), '123,456,789,012,345,678,901.12345');
});
