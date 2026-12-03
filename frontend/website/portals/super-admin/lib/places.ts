/**
 * India's states, their cities and the pincode check, for Add School.
 *
 * They live with the principal portal's School Profile (Setup > General), whose
 * document Add School now starts: the same lists and the same India Post check
 * mean the principal opens a profile in the spellings their own page uses and
 * saves it without a correction. Re-exported rather than copied, as the staff
 * portal takes the principal's file writers (portals/staff/lib/exports.ts).
 */
export { SearchSelect, type Option } from "@principal/components/SearchSelect";
export { STATE_OPTIONS, cityOptions, cityForState } from "@principal/lib/admission-options";
export { PinNote, usePincodeCheck } from "@principal/lib/pincode-check";
export { COUNTRY_CURRENCY } from "@principal/lib/school-profile";
