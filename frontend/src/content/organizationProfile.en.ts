/*
 * English content for Organization Profile in the admin portal ("/admin/organization-profile").
 * Same pattern as the other content files: components never contain hard-coded text.
 */

import type { OrganizationProfileContent } from './types'

export const organizationProfileEn: OrganizationProfileContent = {
  pageTitle: 'Organization Profile · Admin Portal | Hawkim',
  title: 'Organization Profile',
  subtitle: "View your organization's details in Hawkim.",
  detailsTitle: 'Organization Information',
  nationalAddressTitle: 'National Address',
  location: {
    legend: 'Location',
    options: { national: 'National Address', maps: 'Google Maps Link' },
    shown: { national: 'The five National Address fields are shown.', maps: 'The Google Maps Link field is shown.' },
  },
  previousAddress: {
    label: 'Previous Address',
    note: 'Addresses are now saved as a National Address or a Google Maps Link. Your previous address is shown for reference and is not changed.',
  },
  fields: {
    name: { label: 'Organization Name', placeholder: 'e.g. Riyadh Pharma' },
    email: { label: 'Organization Email', placeholder: 'e.g. info@example.com' },
    description: { label: 'Description', placeholder: 'What your organization does' },
    buildingNumber: { label: 'Building Number', hint: '4 digits' },
    streetName: { label: 'Street Name' },
    district: { label: 'District' },
    city: { label: 'City' },
    postalCode: { label: 'Postal Code', hint: '5 digits' },
    mapsUrl: { label: 'Google Maps Link', placeholder: 'https://maps.google.com/…', hint: 'Starts with https://' },
    website: { label: 'Website', formLabel: 'Website (Optional)', placeholder: 'https://www.example.com', hint: 'Starts with https://' },
  },
  notSet: 'Not set',
  opensInNewTab: '{label} (opens in a new tab)',
  edit: 'Edit',
  save: 'Save Changes',
  saving: 'Saving…',
  cancel: 'Cancel',
  readOnly: 'Only the Super Admin can change the organization profile.',
  loading: 'Loading the organization profile…',
  loadFailed: "The organization profile couldn't be loaded.",
  retry: 'Try Again',
  saved: 'Organization profile saved.',
  notSaved: "The organization profile wasn't saved:",
  errors: {
    required: {
      name: 'Enter the organization name.',
      email: "Enter the organization's email.",
      description: 'Enter a description.',
      buildingNumber: 'Enter the building number.',
      streetName: 'Enter the street name.',
      district: 'Enter the district.',
      city: 'Enter the city.',
      postalCode: 'Enter the postal code.',
      mapsUrl: 'Enter the Google Maps link.',
    },
    buildingNumberInvalid: 'Enter the 4-digit building number.',
    postalCodeInvalid: 'Enter the 5-digit postal code.',
    emailInvalid: 'Enter a valid email address, e.g. name@example.com.',
    urlInvalid: 'Enter a full link starting with https://, e.g. https://www.example.com.',
    mapsUrlInvalid: 'Enter a Google Maps link.',
    tooLong: 'Use {max} characters or fewer.',
  },
  failures: {
    forbidden: 'Only the Super Admin can change the organization profile. Refresh the page.',
    invalid: 'Check the fields and try again.',
    failed: 'Check your connection and try again.',
  },
  copyEmail: 'Copy the organization’s email',
  copied: 'Email copied',
  copyFailed: 'Could not copy email. Select and copy the address.',
  discard: {
    title: 'Discard unsaved changes?',
    description: "Your changes to the organization profile haven't been saved. If you leave now, they'll be lost.",
    keep: 'Keep Editing',
    discard: 'Discard Changes',
  },
}
