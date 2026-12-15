export const subjectSuggestions = [
  "Matematika",
  "Matematika Tingkat Lanjut",
  "Bahasa Indonesia",
  "Bahasa Indonesia Tingkat Lanjut",
  "Bahasa Inggris",
  "Fisika",
  "Kimia",
  "Biologi",
  "Ekonomi",
  "Sosiologi",
  "Geografi",
  "Sejarah",
  "Sejarah Tingkat Lanjut",
  "Pendidikan Pancasila",
  "Pendidikan Agama Islam dan Budi Pekerti",
  "Pendidikan Jasmani, Olahraga dan Kesehatan",
  "Seni dan Budaya",
  "Informatika",
  "Prakarya dan Kewirausahaan",
  "Bahasa Daerah",
];

export function normalizeSubjectName(subject: string) {
  const trimmedSubject = subject.trim();
  return trimmedSubject.toLocaleLowerCase("id-ID") === "pendidikan agama islam"
    ? "PAI"
    : trimmedSubject;
}

const teacherAssignmentSubjectNames: Record<string, string> = {
  prakarya: "Prakarya dan Kewirausahaan",
  pai: "Pendidikan Agama Islam dan Budi Pekerti",
  "pendidikan agama islam": "Pendidikan Agama Islam dan Budi Pekerti",
  ppkn: "Pendidikan Pancasila",
  "seni budaya": "Seni dan Budaya",
  pjok: "Pendidikan Jasmani, Olahraga dan Kesehatan",
};

export function normalizeTeacherAssignmentSubject(subject: string) {
  const trimmedSubject = subject.trim();
  return teacherAssignmentSubjectNames[trimmedSubject.toLocaleLowerCase("id-ID")] ?? trimmedSubject;
}
