/**
 * India's states and union territories, and their main cities (one list with
 * backend/erp-service/app/india_places.py). The State box is a list of these when
 * the country is India, the City box suggests the chosen state's cities, and a
 * city named here under another state is refused (Principal BUG-292, BUG-295, BUG-298).
 */

export const STATE_CITIES: Record<string, string[]> = {
  "Andhra Pradesh": [
    "Visakhapatnam",
    "Vijayawada",
    "Guntur",
    "Nellore",
    "Kurnool",
    "Tirupati",
    "Kakinada",
    "Rajahmundry",
    "Anantapur",
    "Amaravati"
  ],
  "Arunachal Pradesh": [
    "Itanagar",
    "Naharlagun",
    "Pasighat",
    "Tawang"
  ],
  "Assam": [
    "Guwahati",
    "Dispur",
    "Silchar",
    "Dibrugarh",
    "Jorhat",
    "Tezpur",
    "Nagaon"
  ],
  "Bihar": [
    "Patna",
    "Gaya",
    "Bhagalpur",
    "Muzaffarpur",
    "Darbhanga",
    "Purnia",
    "Arrah",
    "Begusarai"
  ],
  "Chhattisgarh": [
    "Raipur",
    "Bhilai",
    "Bilaspur",
    "Korba",
    "Durg",
    "Rajnandgaon"
  ],
  "Goa": [
    "Panaji",
    "Margao",
    "Vasco da Gama",
    "Mapusa",
    "Ponda"
  ],
  "Gujarat": [
    "Ahmedabad",
    "Surat",
    "Vadodara",
    "Rajkot",
    "Bhavnagar",
    "Jamnagar",
    "Gandhinagar",
    "Junagadh",
    "Anand"
  ],
  "Haryana": [
    "Gurugram",
    "Gurgaon",
    "Faridabad",
    "Panipat",
    "Ambala",
    "Rohtak",
    "Hisar",
    "Karnal",
    "Sonipat",
    "Panchkula"
  ],
  "Himachal Pradesh": [
    "Shimla",
    "Dharamshala",
    "Mandi",
    "Solan",
    "Kullu",
    "Manali"
  ],
  "Jharkhand": [
    "Ranchi",
    "Jamshedpur",
    "Dhanbad",
    "Bokaro",
    "Hazaribagh",
    "Deoghar"
  ],
  "Karnataka": [
    "Bengaluru",
    "Bangalore",
    "Mysuru",
    "Mysore",
    "Mangaluru",
    "Hubballi",
    "Belagavi",
    "Kalaburagi",
    "Davanagere",
    "Shivamogga"
  ],
  "Kerala": [
    "Thiruvananthapuram",
    "Kochi",
    "Kozhikode",
    "Thrissur",
    "Kollam",
    "Kannur",
    "Alappuzha",
    "Palakkad"
  ],
  "Madhya Pradesh": [
    "Bhopal",
    "Indore",
    "Jabalpur",
    "Gwalior",
    "Ujjain",
    "Sagar",
    "Rewa",
    "Satna"
  ],
  "Maharashtra": [
    "Mumbai",
    "Pune",
    "Nagpur",
    "Nashik",
    "Thane",
    "Aurangabad",
    "Solapur",
    "Kolhapur",
    "Navi Mumbai",
    "Amravati"
  ],
  "Manipur": [
    "Imphal",
    "Thoubal",
    "Churachandpur"
  ],
  "Meghalaya": [
    "Shillong",
    "Tura",
    "Jowai"
  ],
  "Mizoram": [
    "Aizawl",
    "Lunglei",
    "Champhai"
  ],
  "Nagaland": [
    "Kohima",
    "Dimapur",
    "Mokokchung"
  ],
  "Odisha": [
    "Bhubaneswar",
    "Cuttack",
    "Rourkela",
    "Berhampur",
    "Sambalpur",
    "Puri",
    "Balasore"
  ],
  "Punjab": [
    "Ludhiana",
    "Amritsar",
    "Jalandhar",
    "Patiala",
    "Bathinda",
    "Mohali",
    "Pathankot"
  ],
  "Rajasthan": [
    "Jaipur",
    "Jodhpur",
    "Udaipur",
    "Kota",
    "Ajmer",
    "Bikaner",
    "Alwar",
    "Bhilwara"
  ],
  "Sikkim": [
    "Gangtok",
    "Namchi",
    "Gyalshing"
  ],
  "Tamil Nadu": [
    "Chennai",
    "Coimbatore",
    "Madurai",
    "Tiruchirappalli",
    "Salem",
    "Tirunelveli",
    "Erode",
    "Vellore",
    "Thoothukudi"
  ],
  "Telangana": [
    "Hyderabad",
    "Warangal",
    "Nizamabad",
    "Karimnagar",
    "Khammam",
    "Secunderabad"
  ],
  "Tripura": [
    "Agartala",
    "Udaipur (Tripura)",
    "Dharmanagar"
  ],
  "Uttar Pradesh": [
    "Lucknow",
    "Kanpur",
    "Ghaziabad",
    "Agra",
    "Varanasi",
    "Meerut",
    "Prayagraj",
    "Allahabad",
    "Noida",
    "Greater Noida",
    "Bareilly",
    "Aligarh",
    "Moradabad",
    "Gorakhpur",
    "Jhansi"
  ],
  "Uttarakhand": [
    "Dehradun",
    "Haridwar",
    "Roorkee",
    "Haldwani",
    "Rudrapur",
    "Rishikesh",
    "Nainital"
  ],
  "West Bengal": [
    "Kolkata",
    "Howrah",
    "Durgapur",
    "Asansol",
    "Siliguri",
    "Bardhaman",
    "Kharagpur"
  ],
  "Andaman and Nicobar Islands": [
    "Port Blair"
  ],
  "Chandigarh": [
    "Chandigarh"
  ],
  "Dadra and Nagar Haveli and Daman and Diu": [
    "Daman",
    "Diu",
    "Silvassa"
  ],
  "Delhi": [
    "New Delhi",
    "Delhi",
    "Dwarka",
    "Rohini"
  ],
  "Jammu and Kashmir": [
    "Srinagar",
    "Jammu",
    "Anantnag",
    "Baramulla"
  ],
  "Ladakh": [
    "Leh",
    "Kargil"
  ],
  "Lakshadweep": [
    "Kavaratti"
  ],
  "Puducherry": [
    "Puducherry",
    "Pondicherry",
    "Karaikal"
  ]
};

export const INDIAN_STATES = Object.keys(STATE_CITIES);

/** The one state a known city belongs to; a name two states share is not listed. */
export const CITY_STATE: Record<string, string> = (() => {
  const seen = new Map<string, string[]>();
  for (const [s, cs] of Object.entries(STATE_CITIES)) for (const c of cs) seen.set(c.toLowerCase(), [...(seen.get(c.toLowerCase()) ?? []), s]);
  return Object.fromEntries([...seen].filter(([, ss]) => ss.length === 1).map(([c, ss]) => [c, ss[0]!]));
})();

/** Common short forms and older names, each to its state: UP, MP, TN, WB, J&K, NCT of Delhi, Orissa... */
export const STATE_ALIASES: Record<string, string[]> = {
  "Andhra Pradesh": [
    "AP"
  ],
  "Arunachal Pradesh": [
    "AR"
  ],
  "Assam": [
    "AS"
  ],
  "Bihar": [
    "BR"
  ],
  "Chhattisgarh": [
    "CG",
    "Chattisgarh",
    "Chhatisgarh"
  ],
  "Goa": [
    "GA"
  ],
  "Gujarat": [
    "GJ"
  ],
  "Haryana": [
    "HR"
  ],
  "Himachal Pradesh": [
    "HP"
  ],
  "Jharkhand": [
    "JH"
  ],
  "Karnataka": [
    "KA"
  ],
  "Kerala": [
    "KL"
  ],
  "Madhya Pradesh": [
    "MP"
  ],
  "Maharashtra": [
    "MH"
  ],
  "Manipur": [
    "MN"
  ],
  "Meghalaya": [
    "ML"
  ],
  "Mizoram": [
    "MZ"
  ],
  "Nagaland": [
    "NL"
  ],
  "Odisha": [
    "OD",
    "OR",
    "Orissa"
  ],
  "Punjab": [
    "PB"
  ],
  "Rajasthan": [
    "RJ"
  ],
  "Sikkim": [
    "SK"
  ],
  "Tamil Nadu": [
    "TN",
    "Tamilnadu"
  ],
  "Telangana": [
    "TS",
    "TG"
  ],
  "Tripura": [
    "TR"
  ],
  "Uttar Pradesh": [
    "UP"
  ],
  "Uttarakhand": [
    "UK",
    "UA",
    "Uttaranchal"
  ],
  "West Bengal": [
    "WB"
  ],
  "Andaman and Nicobar Islands": [
    "AN",
    "A&N",
    "Andaman and Nicobar",
    "Andaman & Nicobar"
  ],
  "Chandigarh": [
    "CH"
  ],
  "Dadra and Nagar Haveli and Daman and Diu": [
    "DNH",
    "DD",
    "DNHDD",
    "Daman and Diu",
    "Dadra and Nagar Haveli"
  ],
  "Delhi": [
    "DL",
    "NCT",
    "NCT of Delhi",
    "NCT Delhi",
    "New Delhi",
    "National Capital Territory of Delhi"
  ],
  "Jammu and Kashmir": [
    "JK",
    "J&K",
    "J and K",
    "Jammu & Kashmir"
  ],
  "Ladakh": [
    "LA"
  ],
  "Lakshadweep": [
    "LD"
  ],
  "Puducherry": [
    "PY",
    "Pondicherry"
  ]
};

const stateKey = (s: string) => s.toLowerCase().replace(/\./g, "").replace(/\s*&\s*/g, " and ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const CANON = new Map<string, string>([
  ...INDIAN_STATES.map((s) => [stateKey(s), s] as [string, string]),
  ...Object.entries(STATE_ALIASES).flatMap(([s, al]) => al.map((a) => [stateKey(a), s] as [string, string])),
]);

/** The state ``raw`` names, spelt as the list spells it (case, spaces, "&"/"and" and short forms ignored), or null. */
export function canonicalState(raw: string): string | null {
  return CANON.get(stateKey(raw)) ?? null;
}
