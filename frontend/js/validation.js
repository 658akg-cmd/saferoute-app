
// Check all report form values.
function validateReport(values) {
  const errors = {};

  // Check category.
  if (!values.category) {
    errors.category = "Please select a category.";
  }

  // Check severity.
  const severity = Number(values.severity);

  if (
    values.severity === "" ||
    !Number.isInteger(severity) ||
    severity < 1 ||
    severity > 5
  ) {
    errors.severity = "Please select a severity from 1 to 5.";
  }

  // Check description.
  const description = values.description.trim();

  if (description.length === 0) {
    errors.description = "Please enter a description.";
  } else if (description.length > 500) {
    errors.description = "Description cannot exceed 500 characters.";
  }

  // Check latitude.
  const latitude = Number(values.lat);

  if (
    values.lat === "" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90
  ) {
    errors.latitude = "Enter a valid latitude between -90 and 90.";
  }

  // Check longitude.
  const longitude = Number(values.lng);

  if (
    values.lng === "" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    errors.longitude = "Enter a valid longitude between -180 and 180.";
  }

  return errors;
}
