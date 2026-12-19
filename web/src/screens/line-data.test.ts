import { expect, test } from "vitest";
import { zeroShareNote } from "./line-data.ts";

const cap = { currency: "EUR", amount: "1000000000" };
const payers = [
  { payer: "CANA", weightBps: 4000, cap, allowance: "900000000", balance: "4000000000" },
  { payer: "CLUIS", weightBps: 3500, cap, allowance: "900000000", balance: "0" },
  { payer: "CMARTA", weightBps: 2500, cap, allowance: "0", balance: "2000000000" },
];
const names = { CANA: "Ana · Madrid", CLUIS: "Luis · Toronto", CMARTA: "Marta · London" };

test("a zero share is explained from the line: whose wallet or allowance ran out, and who covered it", () => {
  const shares = [
    { payer: "CANA", amount: "158315077" },
    { payer: "CLUIS", amount: "0" },
    { payer: "CMARTA", amount: "98946923" },
  ];
  expect(zeroShareNote(shares, { payers, names })).toBe(
    "Luis · Toronto has an empty wallet, so Ana · Madrid and Marta · London covered that share.",
  );
  const two = [
    { payer: "CANA", amount: "257262000" },
    { payer: "CLUIS", amount: "0" },
    { payer: "CMARTA", amount: "0" },
  ];
  expect(zeroShareNote(two, { payers, names })).toBe(
    "Luis · Toronto has an empty wallet and Marta · London has no allowance left, so Ana · Madrid covered those shares.",
  );
});

test("no note when everyone put in, or nobody did", () => {
  expect(zeroShareNote([{ payer: "CANA", amount: "1" }], { payers, names })).toBeNull();
  expect(zeroShareNote([{ payer: "CLUIS", amount: "0" }], { payers, names })).toBeNull();
});
