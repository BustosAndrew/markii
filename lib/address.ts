import type { CartAddress } from "./db/schema";

/**
 * Postal addresses: reading a state however it was typed, saying what is missing,
 * and writing one out (D88). Pure, and safe in the browser: the cart uses it.
 */

/** Countries whose states a shopper picks from a list: the ones merchants set rates and taxes by. */
const REGIONS: Record<string, string> = {
  US:
    "AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|DE:Delaware|" +
    "DC:District of Columbia|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|IN:Indiana|IA:Iowa|KS:Kansas|" +
    "KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|MN:Minnesota|MS:Mississippi|" +
    "MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|" +
    "NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|RI:Rhode Island|" +
    "SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|" +
    "WV:West Virginia|WI:Wisconsin|WY:Wyoming|AS:American Samoa|GU:Guam|MP:Northern Mariana Islands|" +
    "PR:Puerto Rico|VI:U.S. Virgin Islands|AA:Armed Forces Americas|AE:Armed Forces Europe|AP:Armed Forces Pacific",
  CA:
    "AB:Alberta|BC:British Columbia|MB:Manitoba|NB:New Brunswick|NL:Newfoundland and Labrador|" +
    "NT:Northwest Territories|NS:Nova Scotia|NU:Nunavut|ON:Ontario|PE:Prince Edward Island|QC:Quebec|" +
    "SK:Saskatchewan|YT:Yukon",
  AU:
    "ACT:Australian Capital Territory|NSW:New South Wales|NT:Northern Territory|QLD:Queensland|" +
    "SA:South Australia|TAS:Tasmania|VIC:Victoria|WA:Western Australia",
};

export type Region = { code: string; name: string };

/** The states to pick from, or an empty list where it is typed. */
export function regionsOf(country: string): Region[] {
  return (REGIONS[country.toUpperCase()] ?? "")
    .split("|")
    .filter(Boolean)
    .map((r) => ({ code: r.slice(0, r.indexOf(":")), name: r.slice(r.indexOf(":") + 1) }));
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toUpperCase();

/**
 * One spelling for a state, so "California", "california" and "CA" are the same
 * place. Where there is no list, what was typed, upper-cased.
 */
export function regionCode(country: string, region: string | null | undefined): string | null {
  const typed = plain(region ?? "");
  if (!typed) return null;
  return regionsOf(country).find((r) => r.code === typed || plain(r.name) === typed)?.code ?? typed;
}

/** An address as it is stored: codes for the country and state, and blanks left out. */
export function normalizeAddress(address: CartAddress): CartAddress {
  const text = (v: string | null | undefined) => v?.trim() || null;
  const country = address.country.trim().toUpperCase();
  const listed = regionsOf(country).length > 0;
  return {
    name: text(address.name),
    line1: address.line1.trim(),
    line2: text(address.line2),
    city: address.city.trim(),
    province: listed ? regionCode(country, address.province) : text(address.province),
    postalCode: text(address.postalCode),
    country,
    phone: text(address.phone),
  };
}

/** Whether a parcel could be sent to it. A rate is quoted from less, often the country alone. */
export function canDeliverTo(address: CartAddress | null | undefined): boolean {
  return Boolean(address?.name?.trim() && address.line1?.trim() && address.city?.trim() && address.country?.trim());
}

/** Whether a normalized country code is not one we know. */
export const unknownCountry = (code: string) => !COUNTRY_CODES.split(" ").includes(code);

/** What is still missing before a parcel could be sent, in the order it is asked for. */
export function missingFrom(address: Partial<CartAddress>): string[] {
  const country = address.country?.trim().toUpperCase() ?? "";
  const listed = regionsOf(country);
  return [
    unknownCountry(country) ? "country" : null,
    address.name?.trim() ? null : "name",
    address.line1?.trim() ? null : "address",
    address.city?.trim() ? null : "city",
    listed.length === 0 || listed.some((r) => r.code === regionCode(country, address.province)) ? null : "state",
    !needsPostalCode(country) || address.postalCode?.trim() ? null : "postal code",
  ].filter((m) => m !== null);
}

/** Places with no postal codes, where asking for one would stop somebody buying. */
const NO_POSTAL_CODE = new Set(
  ("AE AG AO AW BF BI BJ BO BQ BS BW BZ CD CF CG CI CK CM CW DJ DM ER FJ GA GD GH GM GQ GY HK JM KI KM KN KP LC LY " +
    "ML MO MR MW NR NU QA RW SB SC SL SR ST SX SY TD TF TG TK TL TO TV UG VU YE ZW").split(" "),
);

export function needsPostalCode(country: string): boolean {
  return !NO_POSTAL_CODE.has(country.toUpperCase());
}

export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The address as it is written on a parcel, one string per line, with the phone last. */
export function addressLines(address: CartAddress, locale = "en"): string[] {
  const place = [address.city, [address.province, address.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [
    address.name,
    address.line1,
    address.line2,
    place,
    address.country ? countryName(address.country.toUpperCase(), locale) : null,
    address.phone,
  ].filter((l): l is string => Boolean(l?.trim()));
}

/** ISO 3166-1, every assigned code. */
const COUNTRY_CODES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW";

/** Every country, named and sorted in `locale`. */
export function countries(locale: string): Region[] {
  return COUNTRY_CODES.split(" ")
    .map((code) => ({ code, name: countryName(code, locale) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}
