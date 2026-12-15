import { lazy, Suspense } from "react";
import type { SchoolUser } from "../../context/school-context";

const StudentPortal = lazy(() => import("./StudentPortal"));
const AdminPortal = lazy(() => import("./AdminPortal"));
const TeacherMonitor = lazy(() => import("./TeacherMonitor"));

export default function KelulusanModule({ currentUser }: { currentUser: SchoolUser }) {
  return (
    <Suspense fallback={<div className="graduation-loading" role="status">Menyiapkan modul kelulusan…</div>}>
      {currentUser.role === "siswa"
        ? <StudentPortal currentUser={currentUser} />
        : ["guru", "wali_kelas"].includes(currentUser.role)
          ? <TeacherMonitor />
          : <AdminPortal currentUser={currentUser} />}
    </Suspense>
  );
}
