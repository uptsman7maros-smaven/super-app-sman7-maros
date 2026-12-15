import { useCallback, useEffect, useMemo, useState } from "react";
import { useAutoDismissMessage } from "./hooks/useAutoDismissMessage";
import { supabase } from "./lib/supabase";
import { BookOpen, CalendarDays, ClipboardCheck, FileText, BellRing, ExternalLink, Plus, Search, RefreshCw, Trash2, CheckCircle2, GraduationCap, Megaphone } from "lucide-react";
import type { SchoolUser } from "./context/school-context";
import { useSchoolContext } from "./context/useSchoolContext";
import { subjectSuggestions, normalizeTeacherAssignmentSubject } from "./services/subjectCatalog";
import "./Akademik.css";
import "./AkademikPermissions.css";

type RecordRow = {
 id:string; category:string; title:string; detail:string|null; owner:string|null; due_date:string|null;
 status:string; link_url:string|null; created_at:string; class_id:string|null; academic_year_id:string|null;
 teacher_id:string|null; subject:string|null;
};
type ClassOption = { id:string; name:string; grade_level:number; academic_year_id?:string };
type TeacherAssignment = { assignment_id:string; subject:string; class_id:string; class_name:string; grade_level:number };
type AdminTeacher = { id:string; profile_id:string|null; full_name:string; nip:string|null };
type AdminAssignment = { id:string; teacher_id:string; class_id:string; subject:string; subject_group:"Umum"|"Pilihan"|"Muatan Lokal" };
type GraduationGradeRecord = { record_id:string; student_name:string; nisn:string; nis:string|null; class_name:string; grades_json:{subject:string;score:number|string|null;notes?:string}[] };
type TeacherGradeContext = { assignments:TeacherAssignment[]; records:GraduationGradeRecord[] };
const categories = ["Jadwal Mengajar","Pembagian Tugas","Perangkat Ajar","Administrasi Guru","Materi Kelas","Tugas Kelas","Pengumuman","Kehadiran Mengajar","Tautan E-learning"];
const studentCategories = ["Jadwal Mengajar","Materi Kelas","Tugas Kelas","Pengumuman","Tautan E-learning"];
const emptyForm = { category:"Jadwal Mengajar", title:"", detail:"", owner:"", due_date:"", status:"Belum selesai", link_url:"", class_id:"", subject:"" };
const isTeacherAssignment = (value: unknown): value is TeacherAssignment => {
 if (!value || typeof value !== "object") return false;
 const row = value as Record<string, unknown>;
 return typeof row.assignment_id === "string" && typeof row.subject === "string"
  && typeof row.class_id === "string" && typeof row.class_name === "string"
  && typeof row.grade_level === "number";
};
const isClassOption = (value: unknown): value is ClassOption => {
 if (!value || typeof value !== "object") return false;
 const row = value as Record<string, unknown>;
 return typeof row.id === "string" && typeof row.name === "string" && typeof row.grade_level === "number"
  && (row.academic_year_id === undefined || typeof row.academic_year_id === "string");
};
const fmt = (v:string|null) => v ? new Date(v+"T00:00:00").toLocaleDateString("id-ID",{day:"2-digit",month:"short",year:"numeric"}) : "—";
export default function Akademik({ userRole = "", currentUser = null }: { userRole?: string; currentUser?: SchoolUser | null }) {
 const { activeAcademicYear } = useSchoolContext();
 const activeAcademicYearId=activeAcademicYear?.id;
 const currentClassId=currentUser?.class_id;
 const isStudent=userRole==="siswa";
 const canManage=["super_admin","operator","guru"].includes(userRole);
 const canDelete=["super_admin","operator"].includes(userRole);
 const [rows,setRows]=useState<RecordRow[]>([]);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 useAutoDismissMessage(notice,setNotice);
 const [tab,setTab]=useState("Semua");
 const [search,setSearch]=useState("");
 const [showForm,setShowForm]=useState(false);
 const [form,setForm]=useState(emptyForm);
 const [saving,setSaving]=useState(false);
 const [filter,setFilter]=useState("Semua");
 const [classOptions,setClassOptions]=useState<ClassOption[]>([]);
 const [teacherAssignments,setTeacherAssignments]=useState<TeacherAssignment[]>([]);
 const isAdmin=["super_admin","operator"].includes(userRole);
 const [adminTeachers,setAdminTeachers]=useState<AdminTeacher[]>([]);
 const [adminAssignments,setAdminAssignments]=useState<AdminAssignment[]>([]);
 const [assignmentTeacherId,setAssignmentTeacherId]=useState("");
 const [assignmentSubject,setAssignmentSubject]=useState("");
 const [assignmentGroup,setAssignmentGroup]=useState<"Umum"|"Pilihan"|"Muatan Lokal">("Umum");
 const [assignmentClassIds,setAssignmentClassIds]=useState<string[]>([]);
 const [teacherGradeContext,setTeacherGradeContext]=useState<TeacherGradeContext|null>(null);
 const [gradeDrafts,setGradeDrafts]=useState<Record<string,string>>({});
 const [gradeSavingKey,setGradeSavingKey]=useState("");
 useEffect(()=>{
  let active=true;
  const loadClassOptions=async()=>{
   try {
    if(userRole==="guru"){
     const {data,error}=await supabase.rpc("get_my_attendance_subject_assignments");
     if(error) throw error;
     if(!Array.isArray(data)||!data.every(isTeacherAssignment)) throw new Error("Daftar kelas dan mata pelajaran tidak valid.");
     if(active) {
      setTeacherAssignments(data);
      setClassOptions([...new Map(data.map(item=>[item.class_id,{id:item.class_id,name:item.class_name,grade_level:item.grade_level}])).values()]);
     }
    }else if(["super_admin","operator"].includes(userRole)){
     let query=supabase.from("classes").select("id,name,grade_level,academic_year_id").order("grade_level").order("name");
     if(activeAcademicYearId) query=query.eq("academic_year_id",activeAcademicYearId);
     const {data,error}=await query;
     if(error) throw error;
     if(!Array.isArray(data)||!data.every(isClassOption)) throw new Error("Daftar kelas dari Data Induk tidak valid.");
     if(active) setClassOptions(data);
    }
   }catch(loadError){
    if(active) setError(loadError instanceof Error?loadError.message:"Kelas dan penugasan gagal dimuat.");
   }
  };
  void loadClassOptions();
  return()=>{active=false};
 },[activeAcademicYearId,userRole]);
 useEffect(()=>{
  let active=true;
  const loadAssignmentPanels=async()=>{
   try{
    if(isAdmin){
     const {data,error}=await supabase.rpc("get_academic_teacher_assignment_admin");
     if(error) throw error;
     if(!data || typeof data!=="object") throw new Error("Data penugasan Akademik tidak valid.");
     const payload=data as {teachers?:AdminTeacher[];classes?:ClassOption[];assignments?:AdminAssignment[]};
     if(active){
      setAdminTeachers(Array.isArray(payload.teachers)?payload.teachers:[]);
      setClassOptions(Array.isArray(payload.classes)?payload.classes:[]);
      setAdminAssignments(Array.isArray(payload.assignments)?payload.assignments:[]);
     }
    }
    if(userRole==="guru"){
     const {data,error}=await supabase.rpc("get_my_graduation_teacher_context");
     if(error) throw error;
     if(!data || typeof data!=="object") throw new Error("Data nilai guru tidak valid.");
     const payload=data as Partial<TeacherGradeContext>;
     if(active) setTeacherGradeContext({
      assignments:Array.isArray(payload.assignments)?payload.assignments as TeacherAssignment[]:[],
      records:Array.isArray(payload.records)?payload.records as GraduationGradeRecord[]:[],
     });
    }
   }catch(loadError){
    if(active) setError(loadError instanceof Error?loadError.message:"Data penugasan Akademik gagal dimuat.");
   }
  };
  void loadAssignmentPanels();
  return()=>{active=false};
 },[isAdmin,userRole]);
 const load=useCallback(async()=>{
  setLoading(true);
  setError("");
  try {
   let query=supabase.from("academic_records").select("*").order("created_at",{ascending:false}).limit(500);
   if(isStudent){
    query=query.in("category",studentCategories);
    if(currentClassId){
     query=query.or(`class_id.eq.${currentClassId},and(class_id.is.null,category.eq.Pengumuman)`);
    }else{
     query=query.is("class_id",null).eq("category","Pengumuman");
    }
   }else if(activeAcademicYearId){
    query=query.or(`academic_year_id.eq.${activeAcademicYearId},academic_year_id.is.null`);
   }
   const {data,error}=await query;
   if(error) throw error;
   setRows((data||[]) as RecordRow[]);
  } catch(error) {
   setError(error instanceof Error ? error.message : "Data akademik gagal dimuat.");
  } finally {
   setLoading(false);
  }
 },[activeAcademicYearId,currentClassId,isStudent]);
 useEffect(()=>{const timer=window.setTimeout(()=>{void load()},0);return()=>window.clearTimeout(timer)},[load]);
 const visibleRows=rows;
 const filtered=useMemo(()=>visibleRows.filter(r=>(tab==="Semua"||r.category===tab)&&(filter==="Semua"||r.status===filter)&&(`${r.title} ${r.detail||""} ${r.owner||""} ${r.category}`).toLowerCase().includes(search.toLowerCase())),[visibleRows,tab,filter,search]);
 const overdue=visibleRows.filter(r=>r.due_date && r.due_date < new Date().toISOString().slice(0,10) && r.status!=="Selesai").length;
 const add=async(e:React.FormEvent)=>{
  e.preventDefault();
  if(!canManage)return;
  setSaving(true);
  setNotice("");
  setError("");
  try {
   if(userRole==="guru"&&form.category!=="Pengumuman"&&(!form.class_id||!form.subject)){
    throw new Error("Pilih kelas dan mata pelajaran sesuai penugasan Anda.");
   }
   const owner=userRole==="guru"?currentUser?.full_name||null:form.owner||null;
   const {error}=await supabase.from("academic_records").insert({
    ...form,class_id:form.class_id||null,subject:form.subject||null,
    teacher_id:userRole==="guru"?currentUser?.teacher_id||null:null,
    due_date:form.due_date||null,detail:form.detail||null,owner,link_url:form.link_url||null,
   });
   if(error) throw error;
   setForm(emptyForm);
   setShowForm(false);
   setNotice("Data akademik berhasil disimpan.");
   await load();
  } catch(error) {
   setError(error instanceof Error ? error.message : "Data akademik gagal disimpan.");
  } finally {
   setSaving(false);
  }
 };
 const updateStatus=async(r:RecordRow)=>{
  if(!canUpdateRecord(r))return;
  const status=r.status==="Selesai"?"Belum selesai":"Selesai";
  setError("");
  try {
   const {error}=await supabase.from("academic_records").update({status}).eq("id",r.id);
   if(error) throw error;
   setRows(prev=>prev.map(x=>x.id===r.id?{...x,status}:x));
  } catch(error) {
   setError(error instanceof Error ? error.message : "Status agenda gagal diperbarui.");
  }
 };
 const remove=async(r:RecordRow)=>{
  if(!canDelete)return;
  if(!window.confirm(`Hapus "${r.title}"?`))return;
  setError("");
  try {
   const {error}=await supabase.from("academic_records").delete().eq("id",r.id);
   if(error) throw error;
   setRows(prev=>prev.filter(x=>x.id!==r.id));
   setNotice("Data dihapus.");
  } catch(error) {
   setError(error instanceof Error ? error.message : "Data akademik gagal dihapus.");
  }
 };
 const canUpdateRecord=(record:RecordRow)=>{
  if(userRole!=="guru")return canManage;
  if(!currentUser?.teacher_id||record.teacher_id!==currentUser.teacher_id)return false;
  return (record.category==="Pengumuman"&&record.class_id===null)
   ||teacherAssignments.some(assignment=>assignment.class_id===record.class_id
    &&assignment.subject.toLocaleLowerCase()===String(record.subject??"").toLocaleLowerCase());
 };
 const saveTeacherAssignment=async()=>{
  if(!isAdmin || !assignmentTeacherId) return;
  const subject=normalizeTeacherAssignmentSubject(assignmentSubject);
  if(!subject || !assignmentClassIds.length){
   setError("Guru, mata pelajaran, dan minimal satu kelas wajib dipilih.");
   return;
  }
  setSaving(true);
  setError("");
  setNotice("");
  try{
   const selected=adminAssignments.filter(item=>item.teacher_id===assignmentTeacherId);
   const current=selected.map(item=>({class_id:item.class_id,subject:item.subject,subject_group:item.subject_group}));
   const merged=[...current];
   assignmentClassIds.forEach(classId=>{
    if(!merged.some(item=>item.class_id===classId && item.subject.toLocaleLowerCase("id-ID")===subject.toLocaleLowerCase("id-ID"))){
     merged.push({class_id:classId,subject,subject_group:assignmentGroup});
    }
   });
   const {error}=await supabase.rpc("replace_teacher_subject_assignments",{p_teacher_id:assignmentTeacherId,p_assignments:merged});
   if(error) throw error;
   setNotice(`Penugasan ${subject} berhasil disimpan.`);
   setAssignmentSubject("");
   setAssignmentClassIds([]);
   const {data}=await supabase.rpc("get_academic_teacher_assignment_admin");
   if(data && typeof data==="object"){
    const payload=data as {assignments?:AdminAssignment[]};
    setAdminAssignments(Array.isArray(payload.assignments)?payload.assignments:[]);
   }
  }catch(saveError){
   setError(saveError instanceof Error?saveError.message:"Penugasan Guru-Mapel-Kelas gagal disimpan.");
  }finally{
   setSaving(false);
  }
 };
 const removeTeacherAssignment=async(assignment:AdminAssignment)=>{
  if(!isAdmin) return;
  if(!window.confirm(`Hapus penugasan ${assignment.subject} untuk kelas terpilih?`)) return;
  setSaving(true);
  setError("");
  try{
   const remaining=adminAssignments
    .filter(item=>item.teacher_id===assignment.teacher_id && item.id!==assignment.id)
    .map(item=>({class_id:item.class_id,subject:item.subject,subject_group:item.subject_group}));
   const {error}=await supabase.rpc("replace_teacher_subject_assignments",{p_teacher_id:assignment.teacher_id,p_assignments:remaining});
   if(error) throw error;
   setAdminAssignments(current=>current.filter(item=>item.id!==assignment.id));
   setNotice("Penugasan guru berhasil dihapus.");
  }catch(removeError){
   setError(removeError instanceof Error?removeError.message:"Penugasan gagal dihapus.");
  }finally{
   setSaving(false);
  }
 };
 const saveTeacherGrade=async(recordId:string,subject:string)=>{
  const key=`${recordId}:${subject}`;
  const raw=gradeDrafts[key]?.trim()??"";
  const score=Number(raw.replace(",","."));
  if(!raw || !Number.isFinite(score)||score<0||score>100){
   setError("Nilai harus berupa angka dari 0 sampai 100.");
   return;
  }
  setGradeSavingKey(key);
  setError("");
  try{
   const {error}=await supabase.rpc("save_graduation_teacher_grade",{p_record_id:recordId,p_subject:subject,p_score:score,p_notes:""});
   if(error) throw error;
   setNotice(`Nilai ${subject} berhasil tersinkron ke SKL siswa.`);
   setGradeDrafts(current=>({...current,[key]:""}));
   const {data}=await supabase.rpc("get_my_graduation_teacher_context");
   if(data && typeof data==="object"){
    const payload=data as Partial<TeacherGradeContext>;
    setTeacherGradeContext({
     assignments:Array.isArray(payload.assignments)?payload.assignments as TeacherAssignment[]:[],
     records:Array.isArray(payload.records)?payload.records as GraduationGradeRecord[]:[],
    });
   }
  }catch(saveError){
   setError(saveError instanceof Error?saveError.message:"Nilai siswa gagal disimpan.");
  }finally{
   setGradeSavingKey("");
  }
 };
 const stats=[{label:isStudent?"Agenda belajar":"Total agenda",value:visibleRows.length,icon:CalendarDays,color:"violet"},{label:"Perangkat & administrasi",value:visibleRows.filter(r=>["Perangkat Ajar","Administrasi Guru"].includes(r.category)).length,icon:FileText,color:"blue"},{label:"Tugas belum selesai",value:visibleRows.filter(r=>["Tugas Kelas","Administrasi Guru","Perangkat Ajar"].includes(r.category)&&r.status!=="Selesai").length,icon:ClipboardCheck,color:"orange"},{label:"Melewati tenggat",value:overdue,icon:BellRing,color:"pink"}];
 const availableCategories=isStudent?studentCategories:categories;
 return <div className={`akademik-page${canManage?"":" ak-read-only"}${canDelete?"":" ak-no-delete"}${isStudent?" ak-student":""}`}>
 <div className="ak-hero"><div className="ak-orb ak-orb-one"/><div className="ak-orb ak-orb-two"/><div className="ak-hero-copy"><span className="ak-eyebrow"><GraduationCap size={15}/> PUSAT KEGIATAN AKADEMIK</span><h1>Akademik <span>SMAN 7 Maros</span></h1><p>{isStudent?"Lihat agenda belajar, tugas kelas, pengumuman, dan tautan pembelajaran sekolah.":"Kelola jadwal, perangkat ajar, kegiatan kelas, dan tenggat administrasi dalam satu ruang kerja."}</p><div className="ak-hero-actions"><button onClick={()=>{setShowForm(v=>!v);setError("")}}><Plus size={17}/> Tambah data</button><button className="ak-ghost" onClick={()=>void load()}><RefreshCw size={16}/> Segarkan</button></div></div><div className="ak-hero-art"><div className="ak-book-stack"><BookOpen size={68}/><span>ACADEMIC HUB</span></div></div></div>
 {isAdmin&&<section className="ak-assignment-panel" aria-label="Penugasan Guru Mapel Kelas">
  <div className="ak-section-head"><div><span className="ak-eyebrow">ADMINISTRATOR</span><h2>Penugasan Guru–Mapel–Kelas</h2></div></div>
  <div className="ak-assignment-form">
   <label>Guru<select value={assignmentTeacherId} onChange={e=>setAssignmentTeacherId(e.target.value)}><option value="">Pilih guru</option>{adminTeachers.map(teacher=><option value={teacher.id} key={teacher.id}>{teacher.full_name}{teacher.nip?` · ${teacher.nip}`:""}</option>)}</select></label>
   <label>Mata pelajaran<input list="ak-skl-subjects" value={assignmentSubject} onChange={e=>setAssignmentSubject(e.target.value)} placeholder="Contoh: Matematika"/><datalist id="ak-skl-subjects">{subjectSuggestions.map(subject=><option key={subject} value={subject}/>)}</datalist></label>
   <label>Kelompok mapel<select value={assignmentGroup} onChange={e=>setAssignmentGroup(e.target.value as typeof assignmentGroup)}><option>Umum</option><option>Pilihan</option><option>Muatan Lokal</option></select></label>
   <fieldset className="ak-assignment-classes"><legend>Kelas yang diajar</legend><div>{classOptions.map(classOption=><label key={classOption.id}><input type="checkbox" checked={assignmentClassIds.includes(classOption.id)} onChange={e=>setAssignmentClassIds(current=>e.target.checked?[...new Set([...current,classOption.id])]:current.filter(id=>id!==classOption.id))}/>{classOption.name}</label>)}</div></fieldset>
   <button type="button" className="ak-submit" disabled={saving||!assignmentTeacherId||!assignmentSubject.trim()||!assignmentClassIds.length} onClick={()=>void saveTeacherAssignment()}>{saving?"Menyimpan…":"Simpan Penugasan"}</button>
  </div>
  <div className="ak-assignment-list">
   {adminTeachers
    .filter(teacher=>adminAssignments.some(item=>item.teacher_id===teacher.id))
    .map(teacher=>{
     const items=adminAssignments.filter(item=>item.teacher_id===teacher.id);
     const isOpen=assignmentTeacherId===teacher.id;
     return <article className={`ak-teacher-card${isOpen?" is-open":""}`} key={teacher.id}>
      <button type="button" className="ak-teacher-card-head" onClick={()=>setAssignmentTeacherId(current=>current===teacher.id?"":teacher.id)} aria-expanded={isOpen}>
       <div><strong>{teacher.full_name}</strong><span>{items.length} penugasan · {[...new Set(items.map(item=>item.subject))].join(", ")}</span></div>
       <b>{isOpen?"Tutup":"Lihat kelas"}</b>
      </button>
      {isOpen&&<div className="ak-teacher-card-detail">
       {[...new Map(items.map(item=>[`${item.subject}|${item.subject_group}`,{subject:item.subject,subject_group:item.subject_group,classIds:items.filter(value=>value.subject===item.subject&&value.subject_group===item.subject_group).map(value=>value.class_id)}])).values()].map(group=>{
        const names=group.classIds.map(classId=>classOptions.find(option=>option.id===classId)?.name).filter(Boolean);
        return <div className="ak-teacher-mapel" key={`${group.subject}-${group.subject_group}`}>
         <div><strong>{group.subject}</strong><span>{group.subject_group}</span></div>
         <div className="ak-teacher-classes">{names.map(name=><span key={name}>{name}</span>)}</div>
         {items.filter(item=>item.subject===group.subject&&item.subject_group===group.subject_group).map(item=><button type="button" className="ak-teacher-remove" key={item.id} onClick={()=>void removeTeacherAssignment(item)} aria-label={`Hapus ${item.subject} dari ${classOptions.find(option=>option.id===item.class_id)?.name??"kelas"}`}>Hapus dari kelas</button>)}
        </div>;
       })}
      </div>}
     </article>;
    })}
   {!adminAssignments.length&&<p>Belum ada penugasan Guru–Mapel–Kelas pada tahun ajaran aktif.</p>}
  </div>
 </section>}
 {userRole==="guru"&&teacherGradeContext&&teacherGradeContext.assignments.length>0&&<section className="ak-skl-grade-panel" aria-label="Input nilai SKL guru mapel">
  <div className="ak-section-head"><div><span className="ak-eyebrow">NILAI SKL</span><h2>Input Nilai Mata Pelajaran</h2></div></div>
  {teacherGradeContext.assignments.map(assignment=><div className="ak-grade-class" key={assignment.assignment_id}>
   <h3>{assignment.subject} · {assignment.class_name}</h3>
   <div className="ak-grade-table-wrap"><table><thead><tr><th>Siswa</th><th>NISN</th><th>Nilai saat ini</th><th>Nilai baru</th><th></th></tr></thead><tbody>
    {teacherGradeContext.records.filter(record=>record.class_name===assignment.class_name).map(record=>{
     const current=record.grades_json.find(grade=>grade.subject.toLocaleLowerCase("id-ID")===assignment.subject.toLocaleLowerCase("id-ID"));
     const key=`${record.record_id}:${assignment.subject}`;
     return <tr key={`${assignment.assignment_id}-${record.record_id}`}><td><strong>{record.student_name}</strong></td><td>{record.nisn}</td><td>{current?.score??"—"}</td><td><input type="number" min="0" max="100" step="0.01" aria-label={`Nilai ${assignment.subject} untuk ${record.student_name}`} value={gradeDrafts[key]??""} onChange={e=>setGradeDrafts(current=>({...current,[key]:e.target.value}))}/></td><td><button type="button" disabled={gradeSavingKey===key} onClick={()=>void saveTeacherGrade(record.record_id,assignment.subject)}>{gradeSavingKey===key?"Menyimpan…":"Simpan"}</button></td></tr>;
    })}
   </tbody></table></div>
  </div>)}
 </section>}
  <div className="ak-stats">{stats.map((s,i)=><div className={`ak-stat ${s.color}`} key={s.label} style={{animationDelay:`${i*80}ms`}}><div className="ak-stat-icon"><s.icon size={21}/></div><div><small>{s.label}</small><strong>{s.value}</strong></div></div>)}</div>
  {overdue>0&&<div className="ak-alert"><BellRing size={19}/><div><strong>{overdue} data melewati tenggat</strong><p>Periksa daftar administrasi dan agenda yang belum selesai.</p></div></div>}
  {error&&<div className="ak-message error">Gagal memproses data: {error}. Pastikan tabel akademik tersedia dan izin akses sesuai.</div>}{notice&&<div className="ak-message success"><CheckCircle2 size={17}/>{notice}</div>}
  {showForm&&canManage&&<form className="ak-form" onSubmit={add}>
   <div className="ak-form-head"><div><span className="ak-eyebrow">FORMULIR BARU</span><h2>Tambah agenda akademik</h2></div><button type="button" className="ak-close" onClick={()=>setShowForm(false)}>Tutup</button></div>
   <div className="ak-form-grid">
    <label>Jenis data<select value={form.category} onChange={e=>setForm({...form,category:e.target.value})}>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
    <label>Judul / nama kegiatan<input required value={form.title} onChange={e=>setForm({...form,title:e.target.value})} placeholder="Contoh: Modul ajar Bahasa Indonesia"/></label>
    <label>Guru / penanggung jawab<input value={userRole==="guru"?currentUser?.full_name??"":form.owner} readOnly={userRole==="guru"} onChange={e=>setForm({...form,owner:e.target.value})} placeholder="Nama guru atau penanggung jawab"/></label>
    <label>Kelas<select value={form.class_id} onChange={e=>setForm({...form,class_id:e.target.value,subject:""})}>
     <option value="">{userRole==="guru"?"Pengumuman umum":"Semua kelas / umum"}</option>
     {classOptions.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
    </select></label>
    {userRole==="guru"?<label>Mata pelajaran<select value={form.subject} onChange={e=>setForm({...form,subject:e.target.value})}>
     <option value="">Pilih mata pelajaran</option>
     {[...new Set(teacherAssignments.filter(item=>item.class_id===form.class_id).map(item=>item.subject))].map(subject=><option key={subject}>{subject}</option>)}
    </select></label>:<label>Mata pelajaran<input value={form.subject} onChange={e=>setForm({...form,subject:e.target.value})} placeholder="Opsional"/></label>}
    <label>Tenggat / tanggal<input type="date" value={form.due_date} onChange={e=>setForm({...form,due_date:e.target.value})}/></label>
    <label>Status<select value={form.status} onChange={e=>setForm({...form,status:e.target.value})}><option>Belum selesai</option><option>Dalam proses</option><option>Selesai</option></select></label>
    <label>Tautan LMS / e-learning<input type="url" value={form.link_url} onChange={e=>setForm({...form,link_url:e.target.value})} placeholder="https://..."/></label>
    <label className="wide">Keterangan<textarea rows={3} value={form.detail} onChange={e=>setForm({...form,detail:e.target.value})} placeholder="Kelas, mata pelajaran, instruksi atau catatan"/></label>
   </div>
   <button className="ak-submit" disabled={saving}>{saving?"Menyimpan…":"Simpan data akademik"}</button>
  </form>}
  <section className="ak-content"><div className="ak-section-head"><div><span className="ak-eyebrow">RUANG KERJA SEKOLAH</span><h2>{isStudent?"Informasi Pembelajaran":"Agenda dan administrasi"}</h2></div><div className="ak-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Cari judul, guru, atau keterangan…"/></div></div>
  <div className="ak-tabs">{["Semua",...availableCategories].map(c=><button key={c} className={tab===c?"active":""} onClick={()=>setTab(c)}>{c}</button>)}</div>
  <div className="ak-list-tools"><span>{filtered.length} data ditampilkan</span><select value={filter} onChange={e=>setFilter(e.target.value)}><option>Semua</option><option>Belum selesai</option><option>Dalam proses</option><option>Selesai</option></select></div>
  {loading?<div className="ak-empty">Memuat data akademik…</div>:filtered.length===0?<div className="ak-empty"><div className="ak-empty-icon"><BookOpen size={30}/></div><h3>Belum ada data yang cocok</h3><p>{isStudent?"Belum ada agenda pembelajaran untuk ditampilkan.":"Tambahkan jadwal, perangkat ajar, administrasi, tugas, atau tautan LMS."}</p>{canManage&&<button onClick={()=>setShowForm(true)}>Tambah data pertama</button>}</div>:<div className="ak-records">{filtered.map((r,i)=><article className="ak-record" key={r.id} style={{animationDelay:`${Math.min(i,10)*35}ms`}}><div className="ak-record-icon"><FileText size={21}/></div><div className="ak-record-main"><div className="ak-record-tags"><span>{r.category}</span><span className={`ak-status ${r.status==="Selesai"?"done":r.status==="Dalam proses"?"progress":"pending"}`}>{r.status}</span></div><h3>{r.title}</h3>{r.detail&&<p>{r.detail}</p>}<div className="ak-meta">{r.owner&&<span>Penanggung jawab: {r.owner}</span>}{r.due_date&&<span><CalendarDays size={13}/> Tenggat: {fmt(r.due_date)}</span>}</div></div><div className="ak-record-actions">{r.link_url&&<a href={r.link_url} target="_blank" rel="noreferrer" title="Buka tautan"><ExternalLink size={17}/></a>}{canUpdateRecord(r)&&<button onClick={()=>void updateStatus(r)} title="Ubah status"><CheckCircle2 size={17}/></button>}{canDelete&&<button onClick={()=>void remove(r)} title="Hapus"><Trash2 size={17}/></button>}</div></article>)}</div>}
  </section><footer className="ak-footer"><Megaphone size={16}/> Gunakan tautan LMS resmi sekolah dan pastikan data siswa/guru hanya dapat diakses oleh pengguna berwenang.</footer>
 </div>
}
