/**
 * The 54 African countries, mirrored from the repository root's
 * `lib/constants.ts`.
 *
 * WHY THIS IS A COPY AND NOT AN IMPORT
 * ====================================
 * validation.ts used to import '../../lib/constants' directly. That works on a
 * laptop and breaks in the container: the Docker build context is this folder,
 * a context cannot reach a parent directory, and the parent's lib/ therefore
 * does not exist in the image. The failure was ERR_MODULE_NOT_FOUND for
 * 'file:///lib/constants' — and it did not show up in the UI, which never
 * touches validation, so it would have surfaced only when the backfill started.
 *
 * Duplication is the lesser evil here: the alternative is building from the
 * repository root and shipping the whole Next.js app in an image that only
 * needs one array. A test asserts this list matches the parent's whenever the
 * parent is present, so drift fails CI rather than going unnoticed.
 */
export const AFRICAN_COUNTRIES = [
  "Algeria",
  "Angola",
  "Benin",
  "Botswana",
  "Burkina Faso",
  "Burundi",
  "Cabo Verde",
  "Cameroon",
  "Central African Republic",
  "Chad",
  "Comoros",
  "Democratic Republic of the Congo",
  "Republic of the Congo",
  "Ivory Coast",
  "Djibouti",
  "Egypt",
  "Equatorial Guinea",
  "Eritrea",
  "Eswatini",
  "Ethiopia",
  "Gabon",
  "Gambia",
  "Ghana",
  "Guinea",
  "Guinea-Bissau",
  "Kenya",
  "Lesotho",
  "Liberia",
  "Libya",
  "Madagascar",
  "Malawi",
  "Mali",
  "Mauritania",
  "Mauritius",
  "Morocco",
  "Mozambique",
  "Namibia",
  "Niger",
  "Nigeria",
  "Rwanda",
  "Sao Tome and Principe",
  "Senegal",
  "Seychelles",
  "Sierra Leone",
  "Somalia",
  "South Africa",
  "South Sudan",
  "Sudan",
  "Tanzania",
  "Togo",
  "Tunisia",
  "Uganda",
  "Zambia",
  "Zimbabwe",
] as const;

export type AfricanCountry = (typeof AFRICAN_COUNTRIES)[number];
