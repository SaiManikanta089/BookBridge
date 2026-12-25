/**
 * Centralized mapping of officially recognized ANITS department codes
 * (sourced from anits.edu.in / anits.org curriculum and branch abbreviations).
 * Maps both canonical branch codes and common suffix aliases to their canonical code + name.
 */
export const ANITS_DEPARTMENTS = Object.freeze({
  CSE: { code: 'CSE', name: 'Computer Science and Engineering' },
  CSM: { code: 'CSM', name: 'Computer Science and Engineering (AI & ML)' },
  CSD: { code: 'CSD', name: 'Computer Science and Engineering (Data Science)' },
  CSC: { code: 'CSC', name: 'Computer Science and Engineering (Cyber Security)' },
  AIDS: { code: 'AIDS', name: 'Artificial Intelligence and Data Science' },
  ECE: { code: 'ECE', name: 'Electronics and Communication Engineering' },
  EEE: { code: 'EEE', name: 'Electrical and Electronics Engineering' },
  IT: { code: 'IT', name: 'Information Technology' },
  MECH: { code: 'MECH', name: 'Mechanical Engineering' },
  MEC: { code: 'MECH', name: 'Mechanical Engineering' },
  CIVIL: { code: 'CIVIL', name: 'Civil Engineering' },
  CIV: { code: 'CIVIL', name: 'Civil Engineering' },
  CHE: { code: 'CHE', name: 'Chemical Engineering' },
});

export const CANONICAL_ANITS_DEPARTMENT_CODES = Object.freeze(
  [...new Set(Object.values(ANITS_DEPARTMENTS).map((d) => d.code))]
);

export function resolveAnitsDepartment(rawCode, extraCodes = []) {
  const upper = String(rawCode || '').trim().toUpperCase();
  if (!upper) return null;

  if (Object.prototype.hasOwnProperty.call(ANITS_DEPARTMENTS, upper)) {
    return ANITS_DEPARTMENTS[upper];
  }

  const extras = Array.isArray(extraCodes)
    ? extraCodes.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
    : [];
  if (extras.includes(upper)) {
    return { code: upper, name: upper };
  }

  return null;
}
