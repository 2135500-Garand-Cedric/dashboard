export type Newsletter = {
  id: number;
  title: string;
  issueDate: string;
  originalName: string;
  byteSize: number;
};

export function validIssueDate(date: string) {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(date)) return false;
  const value = new Date(date + "T00:00:00Z");
  return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === date;
}

const months = [
  "janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre",
];

export function newsletterDefaults(filename: string) {
  const name = filename.normalize("NFC").replace(/\.pdf$/i, "").trim();
  const match = /(?:^|\s+[-–—]\s+|\s+)(?:(\d{1,2})\s+([\p{L}]+)\s+(\d{4})|(\d{4}-\d{2}-\d{2}))$/u.exec(name);
  if (match) {
    const month = months.indexOf(match[2]?.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")) + 1;
    const issueDate = match[4] || `${match[3]}-${String(month).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
    if (validIssueDate(issueDate)) return { title: name.slice(0, match.index) || name, issueDate };
  }
  return { title: name, issueDate: "" };
}
