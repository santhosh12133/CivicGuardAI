/** The number people quote on the phone or in a letter. The search finds it. */
export const referenceOf = (issue) =>
  `CF-${issue.id.slice(0, 8).toUpperCase()}`;

/** The street, or null when it could not be looked up when the report was made. */
export const addressOf = (issue) =>
  issue.address && !/^Location \(/.test(issue.address) ? issue.address : null;

export const coordinatesOf = (issue) =>
  `${Number(issue.latitude).toFixed(5)}, ${Number(issue.longitude).toFixed(5)}`;
