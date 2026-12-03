/**
 * Banks a salary account is commonly held with in India, for the Bank picker on
 * Employee Payroll Details (Principal sheet round 9, BUG-19: it was a free-text
 * box). Each carries the 4-letter code that starts its IFSC, so a typed IFSC
 * names its bank. A bank not listed is typed into the picker and kept as typed.
 */
export const INDIAN_BANKS: { name: string; ifsc: string }[] = [
  { name: "State Bank of India", ifsc: "SBIN" },
  { name: "HDFC Bank", ifsc: "HDFC" },
  { name: "ICICI Bank", ifsc: "ICIC" },
  { name: "Axis Bank", ifsc: "UTIB" },
  { name: "Kotak Mahindra Bank", ifsc: "KKBK" },
  { name: "Punjab National Bank", ifsc: "PUNB" },
  { name: "Bank of Baroda", ifsc: "BARB" },
  { name: "Canara Bank", ifsc: "CNRB" },
  { name: "Union Bank of India", ifsc: "UBIN" },
  { name: "Bank of India", ifsc: "BKID" },
  { name: "Indian Bank", ifsc: "IDIB" },
  { name: "Central Bank of India", ifsc: "CBIN" },
  { name: "Indian Overseas Bank", ifsc: "IOBA" },
  { name: "UCO Bank", ifsc: "UCBA" },
  { name: "Bank of Maharashtra", ifsc: "MAHB" },
  { name: "Punjab & Sind Bank", ifsc: "PSIB" },
  { name: "IDBI Bank", ifsc: "IBKL" },
  { name: "IndusInd Bank", ifsc: "INDB" },
  { name: "Yes Bank", ifsc: "YESB" },
  { name: "IDFC FIRST Bank", ifsc: "IDFB" },
  { name: "Federal Bank", ifsc: "FDRL" },
  { name: "South Indian Bank", ifsc: "SIBL" },
  { name: "Karur Vysya Bank", ifsc: "KVBL" },
  { name: "City Union Bank", ifsc: "CIUB" },
  { name: "Tamilnad Mercantile Bank", ifsc: "TMBL" },
  { name: "Karnataka Bank", ifsc: "KARB" },
  { name: "Jammu & Kashmir Bank", ifsc: "JAKA" },
  { name: "RBL Bank", ifsc: "RATN" },
  { name: "Bandhan Bank", ifsc: "BDBL" },
  { name: "CSB Bank", ifsc: "CSBK" },
  { name: "DCB Bank", ifsc: "DCBL" },
  { name: "Dhanlaxmi Bank", ifsc: "DLXB" },
  { name: "AU Small Finance Bank", ifsc: "AUBL" },
  { name: "Equitas Small Finance Bank", ifsc: "ESFB" },
  { name: "Ujjivan Small Finance Bank", ifsc: "UJVN" },
  { name: "Airtel Payments Bank", ifsc: "AIRP" },
  { name: "India Post Payments Bank", ifsc: "IPOS" },
  { name: "Paytm Payments Bank", ifsc: "PYTM" },
  { name: "Standard Chartered Bank", ifsc: "SCBL" },
  { name: "HSBC", ifsc: "HSBC" },
  { name: "Citibank", ifsc: "CITI" },
  { name: "DBS Bank India", ifsc: "DBSS" },
  { name: "The Saraswat Co-operative Bank", ifsc: "SRCB" },
  { name: "Cosmos Co-operative Bank", ifsc: "COSB" },
];

export const BANK_OPTIONS = [...INDIAN_BANKS]
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((b) => ({ value: b.name, label: b.name }));

/** The listed bank an IFSC belongs to, by its first 4 letters; null when not listed. */
export function bankOfIfsc(ifsc: string): string | null {
  const code = ifsc.trim().toUpperCase().slice(0, 4);
  return code.length === 4 ? INDIAN_BANKS.find((b) => b.ifsc === code)?.name ?? null : null;
}
