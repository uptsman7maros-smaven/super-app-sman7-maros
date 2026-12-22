import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useAutoDismissMessage } from './hooks/useAutoDismissMessage'
import type { Session } from '@supabase/supabase-js'
import {
  LayoutDashboard, FilePlus2, Files, Inbox, Send, Archive, ClipboardCheck, Search, Bell,
  X, ChevronLeft, ChevronRight, Plus, RefreshCw, ShieldCheck, Mail, BookOpen, Printer, Download,
  Check, FileText, Sparkles, Upload, Copy, Pencil, Eye, Trash2, UserRound, Settings2
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { getValidSupabaseSession, isSupabaseRateLimitError, supabase } from './lib/supabase'
import { isLetterInProgress } from './lib/letterMetrics'
import JSZip from 'jszip'
import { logAppActivity } from './services/activityLogService'
import { useSchoolContext } from './context/useSchoolContext'
import PersonPicker from './components/shared/PersonPicker'
import { SchoolLetterheadPicker } from './components/shared/SchoolLetterheadPicker'
import { getSchoolLetterhead, getSchoolLetterheadFontSizeStyle, type LetterheadFontSizeKey, type LetterheadSlot, type SchoolSettings } from './services/masterDataService'
import type { PersonOption } from './services/masterDataService'
import './PersuratanModule.css'

type Page = 'dashboard' | 'create' | 'requests' | 'approvals' | 'issued' | 'archive' | 'incoming' | 'outgoing' | 'dispositions' | 'templates' | 'agenda'
type LetterRole = 'administrator' | 'operator' | 'guru_staf' | 'pemohon' | 'staf_tu' | 'kepala_tu' | 'kepala_sekolah' | 'bendahara'
type LetterStatus = 'draft' | 'submitted' | 'in_review' | 'revision' | 'resubmitted' | 'approved' | 'awaiting_number' | 'issued' | 'rejected' | 'archived'
type DispositionStatus = 'assigned' | 'in_progress' | 'completed'
type PaperSize = 'A4' | 'F4'
type LogoPosition = 'left' | 'top' | 'none'
type PageMarginsMm = { top: number; right: number; bottom: number; left: number }
type LetterDocumentMarkup = { html: string; header: string; paperSize: PaperSize; marginsMm: PageMarginsMm; isDraft: boolean; title: string }
type PrincipalSignatureSlot = { id: number; page: number; context: string }
type PrincipalSignatureOccurrence = PrincipalSignatureSlot & {
  element: Element
  positionElement: Element
  nameElement: Element
  positionStart: number
  positionEnd: number
  start: number
  end: number
}
type PrincipalSignatureLayout = { root: HTMLDivElement; occurrences: PrincipalSignatureOccurrence[] }
type TemplateField = {
  name: string
  label: string
  required?: boolean
  type?: 'text' | 'textarea' | 'date' | 'time' | 'auto_user' | 'auto_school' | 'kepala_tu_only' | 'student' | 'teacher'
}
type LetterTemplate = {
  id: string
  category_id?: string | null
  name: string
  description?: string | null
  subject?: string | null
  html_content?: string
  source_file_path?: string | null
  page_settings?: { size?: PaperSize; margin_mm?: number; margins_mm?: PageMarginsMm; logo_position?: LogoPosition }
  requires_principal_approval?: boolean
  requires_number?: boolean
  is_active?: boolean
  available_to_teacher?: boolean
  hide_requester_identity?: boolean
  category?: { name: string; code?: string } | null
  fields_schema: TemplateField[]
}
type LetterRequest = {
  id: string
  request_code: string
  template_id: string
  requester_id: string
  requester_name: string
  requester_nip: string | null
  requester_position: string | null
  subject: string
  form_data: Record<string, unknown>
  status: LetterStatus
  admin_note?: string | null
  created_at: string
  updated_at?: string | null
  approved_at?: string | null
  issued_at?: string | null
  downloaded_at?: string | null
  letter_templates?: {
    name?: string
    category_id?: string | null
    requires_principal_approval?: boolean
    requires_number?: boolean
    available_to_teacher?: boolean
    hide_requester_identity?: boolean
    html_content?: string
    fields_schema?: TemplateField[]
    page_settings?: LetterTemplate['page_settings']
  } | null
  letter_issued?: ({
    id?: string
    letter_number: string
    issue_date: string
    signer_name: string | null
    signer_position: string | null
    signer_nip: string | null
    html_snapshot?: string | null
    tte_html_snapshot?: string | null
  } | null)[] | {
    id?: string
    letter_number: string
    issue_date: string
    signer_name: string | null
    signer_position: string | null
    signer_nip: string | null
    html_snapshot?: string | null
    tte_html_snapshot?: string | null
  } | null
  letter_approvals?: { approver_role: string; decision: string }[] | null
  tte_kepsek_slots?: number[] | null
}
type IssueForm = {
  letter_number: string
  issue_date: string
  signer_name: string
  signer_position: string
  signer_nip: string
  ktu_fields: Record<string, string>
}
type IncomingLetter = {
  id: string
  external_number: string
  sender: string
  subject: string
  letter_date: string | null
  received_date: string
  letter_nature: string
  follow_up_status: string
}
type LetterDisposition = {
  id: string
  incoming_id: string
  assigned_to: string
  instruction: string
  due_date: string | null
  status: DispositionStatus
  follow_up_note: string | null
  created_by: string
  completed_at: string | null
  created_at: string
}
type DispositionAssignee = { user_id: string; full_name: string }
type OutgoingLetter = {
  id: string
  issued_id: string | null
  external_number: string | null
  recipient: string
  subject: string
  letter_date: string
  delivery_status: string
  attachment_path: string | null
}
type LetterCategory = { id: string; name: string; code: string }
type LetterSignatory = { full_name: string; nip: string | null; employment_status: string | null }
type LetterNotification = { id: string; title: string; body: string; created_at: string; is_read: boolean; letter_request_id?: string | null }
type CurrentUser = { id?: string; username?: string; role?: string; full_name?: string; nip_or_nisn?: string; jabatan?: string | null; class_name?: string | null }
type LetterModal = null | { type: 'template' | 'incoming' | 'disposition' | 'notifications' | 'review' | 'issue' | 'preview' }
type NavItem = { label: string; icon: LucideIcon; key: Page }
type LetterForm = Record<string, string>
type StudentLetterPrefill = {
  id: string
  full_name: string
  nisn: string
  class_id: string | null
  class_name: string
  context: string
}
type LetterSubjectProfile = {
  id: string
  kind: 'student' | 'teacher'
  full_name: string
  nis: string | null
  nisn: string | null
  class_name: string | null
  program_name: string | null
  birth_place: string | null
  birth_date: string | null
  gender: string | null
  address: string | null
  parent_name: string | null
  parent_phone: string | null
  nip: string | null
  jabatan: string | null
  pangkat_golongan: string | null
  status_kepegawaian: string | null
  phone: string | null
}

const TOKEN_PATTERN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}|\{\s*([a-zA-Z0-9_]+)\s*\}/g
const KEPSEK_TTE_CODES = ['£', '§', 'ñ', 'µ', 'Ø', 'œ', 'Ð', '¶', 'ø', 'ð', 'ƒ'] as const
const INDONESIAN_MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'] as const
const MAX_SIGNATURE_HTML_LENGTH = 250_000
const MAX_SIGNATURE_CANDIDATES = 100
const MAX_SIGNATURE_WALK_STEPS = 100_000
const MAX_SIGNATURE_TEXT_LENGTH = 100_000
const MAX_PAGE_BREAK_BOUNDARIES = 1_000
const USER_TOKEN_NAMES = new Set(['nama', 'nip', 'jabatan'])
const OFFICE_TOKEN_NAMES = new Set(['nomor_surat', 'tanggal_terbit', 'penandatangan', 'nip_penandatangan'])
const BURSAR_TOKEN_NAMES = new Set(['nama_bendahara', 'nip_bendahara'])
const SCHOOL_TOKEN_NAMES = new Set(['nama_sekolah', 'npsn', 'alamat_sekolah', 'nama_kepala_sekolah', 'nip_kepala_sekolah'])
const SCHOOL_PROFILE_TOKEN_NAMES = SCHOOL_TOKEN_NAMES
const SUBJECT_TOKEN_NAMES = new Set([
  'nama_siswa', 'nama', 'nis', 'nisn', 'kelas', 'peminatan', 'tempat_lahir', 'tanggal_lahir',
  'tempat_tanggal_lahir', 'jenis_kelamin', 'alamat', 'nama_orang_tua', 'no_hp_orang_tua',
  'nip', 'jabatan', 'pangkat_golongan', 'status_kepegawaian', 'no_hp',
])
const TEMPLATE_TOKEN_GROUPS = [
  { label: 'Identitas Siswa', tokens: ['nama_siswa', 'nama', 'nis', 'nisn', 'kelas', 'peminatan', 'tempat_lahir', 'tanggal_lahir', 'tempat_tanggal_lahir', 'jenis_kelamin', 'alamat', 'nama_orang_tua', 'no_hp_orang_tua'] },
  { label: 'Identitas Pegawai', tokens: ['nama', 'nip', 'jabatan', 'pangkat_golongan', 'status_kepegawaian', 'alamat', 'no_hp'] },
  { label: 'Data Sekolah', tokens: ['nama_sekolah', 'npsn', 'alamat_sekolah', 'nama_kepala_sekolah', 'nip_kepala_sekolah'] },
  { label: 'Sistem Surat', tokens: ['nomor_surat', 'tanggal_terbit', 'penandatangan', 'nip_penandatangan', 'perihal', 'lampiran', 'tujuan', 'hari_tanggal', 'jam', 'tempat', 'agenda'] },
] as const
const TU_COMPLETABLE_TOKEN_NAMES = new Set(['hari_tanggal', 'tanggal_surat', 'tempat'])
const GLOBAL_REQUEST_ROLES = new Set<LetterRole>(['administrator', 'operator', 'kepala_tu', 'staf_tu', 'kepala_sekolah'])
const ALLOWED_TEMPLATE_TAGS = new Set([
  'a', 'b', 'blockquote', 'br', 'caption', 'col', 'colgroup', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'i', 'img', 'li', 'ol', 'p', 's', 'span', 'strong', 'sub', 'sup', 'table', 'tbody',
  'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
])
const SAFE_TEMPLATE_STYLE_PROPERTIES = new Set([
  'align-items', 'border', 'border-bottom', 'border-bottom-color', 'border-bottom-style', 'border-bottom-width',
  'border-collapse', 'border-color', 'border-left', 'border-left-color', 'border-left-style', 'border-left-width',
  'border-right', 'border-right-color', 'border-right-style', 'border-right-width', 'border-spacing',
  'border-style', 'border-top', 'border-top-color', 'border-top-style', 'border-top-width', 'border-width',
  'break-after', 'break-before', 'color', 'display', 'float', 'font-family', 'font-size', 'font-style',
  'font-weight', 'gap', 'grid-template-columns', 'height', 'justify-content', 'line-height', 'list-style-type',
  'margin', 'margin-bottom', 'margin-left', 'margin-right', 'margin-top', 'max-height', 'max-width', 'min-height',
  'min-width', 'page-break-after', 'page-break-before', 'padding', 'padding-bottom', 'padding-left',
  'padding-right', 'padding-top', 'position', 'right', 'tab-size', 'text-align', 'text-decoration',
  'text-indent', 'top', 'transform', 'vertical-align', 'white-space', 'width',
])

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character)
}

function tokenNameFromMatch(match: RegExpExecArray) {
  return match[1] ?? match[2] ?? ''
}

function getLocalDateIso(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function parseIssueDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const input = value.trim()
  let year: number
  let month: number
  let day: number
  let match = input.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (match) {
    year = Number(match[1])
    month = Number(match[2])
    day = Number(match[3])
  } else {
    match = input.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/)
    if (match) {
      day = Number(match[1])
      month = Number(match[2])
      year = Number(match[3])
    } else {
      match = input.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/)
      if (!match) return null
      day = Number(match[1])
      const monthName=match[2].toLocaleLowerCase('id-ID')
      month = INDONESIAN_MONTHS.findIndex(name => name.toLocaleLowerCase('id-ID') === monthName) + 1
      year = Number(match[3])
    }
  }
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function formatIssueDate(value: unknown) {
  const isoDate = parseIssueDate(value)
  if (!isoDate) return ''
  const [year, month, day] = isoDate.split('-').map(Number)
  return `${day} ${INDONESIAN_MONTHS[month - 1]} ${year}`
}

function normalizeTemplateField(field: TemplateField): TemplateField {
  const normalized = field.name.toLocaleLowerCase('id-ID')
  if (SCHOOL_TOKEN_NAMES.has(normalized)) return { ...field, required: false, type: 'auto_school' }
  if (TU_COMPLETABLE_TOKEN_NAMES.has(normalized)) return { ...field, required: false, type: 'text' }
  if (OFFICE_TOKEN_NAMES.has(normalized)) return { ...field, required: false, type: 'kepala_tu_only' }
  return field
}

function detectTemplateFields(html: string, existing: TemplateField[] = []): TemplateField[] {
  const existingByName = new Map(existing.map(field => [field.name.toLocaleLowerCase('id-ID'), field]))
  const found = new Set<string>()
  for (const match of html.matchAll(TOKEN_PATTERN)) found.add(tokenNameFromMatch(match))
  return [...found].map(name => {
    const normalized = name.toLocaleLowerCase('id-ID')
    const previous = existingByName.get(normalized)
    if (previous) return normalizeTemplateField({ ...previous, name })
    return normalizeTemplateField({
      name,
      label: normalized.replaceAll('_', ' ').replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase('id-ID')),
      required: !OFFICE_TOKEN_NAMES.has(normalized) && !TU_COMPLETABLE_TOKEN_NAMES.has(normalized) && !SCHOOL_PROFILE_TOKEN_NAMES.has(normalized),
      type: USER_TOKEN_NAMES.has(normalized)
        ? 'auto_user'
        : SCHOOL_PROFILE_TOKEN_NAMES.has(normalized) ? 'auto_school'
          : OFFICE_TOKEN_NAMES.has(normalized) ? 'kepala_tu_only' : 'text',
    })
  })
}

function schoolProfileTokenValue(name: string, settings: SchoolSettings | null) {
  switch (name.toLocaleLowerCase('id-ID')) {
    case 'nama_sekolah': return settings?.school_name?.trim() ?? ''
    case 'npsn': return settings?.npsn?.trim() ?? ''
    case 'alamat_sekolah': return settings?.school_address?.trim() || settings?.letterhead?.trim() || ''
    case 'nama_kepala_sekolah': return settings?.principal_name?.trim() ?? ''
    case 'nip_kepala_sekolah': return settings?.principal_nip?.trim() ?? ''
    default: return ''
  }
}

function parseLetterSubjectProfiles(value: unknown): LetterSubjectProfile[] {
    if (!Array.isArray(value)) return []
    return value.flatMap((item): LetterSubjectProfile[] => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return []
      const row = item as Record<string, unknown>
      if (typeof row.id !== 'string' || (row.kind !== 'student' && row.kind !== 'teacher')
        || typeof row.full_name !== 'string') return []
      const optionalText = (key: string) => typeof row[key] === 'string' ? row[key] as string : null
      return [{
        id: row.id,
        kind: row.kind,
        full_name: row.full_name,
        nis: optionalText('nis'),
        nisn: optionalText('nisn'),
        class_name: optionalText('class_name'),
        program_name: optionalText('program_name'),
        birth_place: optionalText('birth_place'),
        birth_date: optionalText('birth_date'),
        gender: optionalText('gender'),
        address: optionalText('address'),
        parent_name: optionalText('parent_name'),
        parent_phone: optionalText('parent_phone'),
        nip: optionalText('nip'),
        jabatan: optionalText('jabatan'),
        pangkat_golongan: optionalText('pangkat_golongan'),
        status_kepegawaian: optionalText('status_kepegawaian'),
        phone: optionalText('phone'),
      }]
    })
  }

function subjectTokenValues(subject: LetterSubjectProfile | null): LetterForm {
    if (!subject) return {}
    const values: LetterForm = { nama: subject.full_name, nama_siswa: subject.full_name }
    if (subject.kind === 'student') {
      const birthDate = subject.birth_date && /^\d{4}-\d{2}-\d{2}/.test(subject.birth_date)
        ? formatIssueDate(subject.birth_date.slice(0, 10))
        : subject.birth_date || ''
      Object.assign(values, {
        nis: subject.nis || '',
        nisn: subject.nisn || '',
        kelas: subject.class_name || '',
        peminatan: subject.program_name || '',
        tempat_lahir: subject.birth_place || '',
        tanggal_lahir: birthDate,
        tempat_tanggal_lahir: [subject.birth_place, birthDate].filter(Boolean).join(', '),
        jenis_kelamin: subject.gender || '',
        alamat: subject.address || '',
        nama_orang_tua: subject.parent_name || '',
        no_hp_orang_tua: subject.parent_phone || '',
      })
    } else {
      Object.assign(values, {
        nip: subject.nip || '',
        jabatan: subject.jabatan || '',
        pangkat_golongan: subject.pangkat_golongan || '',
        status_kepegawaian: subject.status_kepegawaian || '',
        alamat: subject.address || '',
        no_hp: subject.phone || '',
      })
    }
    return values
  }

  function subjectProfileFromRequest(request: LetterRequest): LetterSubjectProfile | null {
    const formData = request.form_data
    const id = formData.subject_person_id
    const kind = formData.subject_person_kind
    if (typeof id !== 'string' || (kind !== 'student' && kind !== 'teacher')) return null
    const text = (...keys: string[]) => {
      for (const key of keys) {
        const value = formData[key]
        if (typeof value === 'string') return value
      }
      return null
    }
    return {
      id,
      kind,
      full_name: text('subject_person_name', 'nama_siswa', 'nama') || request.requester_name,
      nis: text('nis'),
      nisn: text('nisn'),
      class_name: text('kelas'),
      program_name: text('peminatan'),
      birth_place: text('tempat_lahir'),
      birth_date: text('tanggal_lahir'),
      gender: text('jenis_kelamin'),
      address: text('alamat'),
      parent_name: text('nama_orang_tua'),
      parent_phone: text('no_hp_orang_tua'),
      nip: text('nip', 'NIP'),
      jabatan: text('jabatan'),
      pangkat_golongan: text('pangkat_golongan'),
      status_kepegawaian: text('status_kepegawaian'),
      phone: text('no_hp'),
    }
  }

function subjectFieldValues(subject: LetterSubjectProfile | null, fields: TemplateField[]): LetterForm {
    const values = subjectTokenValues(subject)
    return Object.fromEntries(fields
      .filter(field => SUBJECT_TOKEN_NAMES.has(field.name.toLocaleLowerCase('id-ID')))
      .map(field => [field.name, values[field.name.toLocaleLowerCase('id-ID')] ?? '']))
}

function findPrincipal(signatories: LetterSignatory[]) {
  return signatories.find(item => /kepala\s*sekolah/i.test(item.employment_status || ''))
}

function findBursar(signatories: LetterSignatory[]) {
  return signatories
    .filter(item => /bendahara/i.test(item.employment_status || ''))
    .sort((first, second) => {
      const rank = (status: string | null) => /bendahara\s+pengeluaran/i.test(status || '') ? 0 : 1
      return rank(first.employment_status) - rank(second.employment_status)
    })[0]
}

function schoolOfficerTokenValue(name: string, settings: SchoolSettings | null, signatories: LetterSignatory[]) {
  const principal = findPrincipal(signatories)
  switch (name.toLocaleLowerCase('id-ID')) {
    case 'nama_kepala_sekolah': return principal?.full_name?.trim() || schoolProfileTokenValue(name, settings)
    case 'nip_kepala_sekolah': return principal?.nip?.trim() || schoolProfileTokenValue(name, settings)
    case 'nama_bendahara': return findBursar(signatories)?.full_name?.trim() || ''
    case 'nip_bendahara': return findBursar(signatories)?.nip?.trim() || ''
    default: return ''
  }
}

function isFinalNoNumberApproval(request: LetterRequest) {
  if (request.status !== 'approved' || request.letter_templates?.requires_number !== false) return false
  return !request.letter_templates.requires_principal_approval
    || Boolean(request.letter_approvals?.some(approval => approval.approver_role === 'kepala_sekolah' && approval.decision === 'approved'))
}

function isRequestExpiryEligible(request: LetterRequest) {
  return request.status === 'issued' || isFinalNoNumberApproval(request)
}

function requestExpiryAt(request: LetterRequest) {
  if (!isRequestExpiryEligible(request)) return null
  const start = request.issued_at || request.approved_at || request.updated_at || request.created_at
  const timestamp = Date.parse(start)
  return Number.isFinite(timestamp) ? timestamp + 48 * 60 * 60 * 1000 : null
}

function formatRemainingTime(milliseconds: number) {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000))
  const days = Math.floor(totalMinutes / (24 * 60))
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60)
  const minutes = totalMinutes % 60
  if (days) return `${days} hari ${hours} jam ${minutes} menit`
  if (hours) return `${hours} jam ${minutes} menit`
  return `${minutes} menit`
}

function sanitizeTemplateHtml(value: string): string {
  if (typeof DOMParser === 'undefined') return escapeHtml(value)
  const parsed = new DOMParser().parseFromString(value, 'text/html')
  const sanitizeNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent ?? '')
    if (!(node instanceof Element)) return ''
    const tag = node.tagName.toLocaleLowerCase('en-US')
    if (['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button'].includes(tag)) return ''
    const children = [...node.childNodes].map(sanitizeNode).join('')
    if (!ALLOWED_TEMPLATE_TAGS.has(tag)) return children
    const attributes: string[] = []
    for (const attribute of [...node.attributes]) {
      const name = attribute.name.toLocaleLowerCase('en-US')
      const content = attribute.value.trim()
      if (name === 'style') {
        const safeStyles = content.split(';').map(rule => {
          const separator = rule.indexOf(':')
          if (separator < 0) return ''
          const property = rule.slice(0, separator).trim().toLocaleLowerCase('en-US')
          const styleValue = rule.slice(separator + 1).trim()
          const safePosition = property !== 'position' || /^(static|relative|absolute)$/i.test(styleValue)
          return SAFE_TEMPLATE_STYLE_PROPERTIES.has(property)
            && safePosition
            && !/(?:url\s*\(|expression\s*\(|javascript\s*:|vbscript\s*:|@import|-moz-binding|behavior\s*:)/i.test(styleValue)
            ? `${property}:${styleValue}`
            : ''
        }).filter(Boolean).join(';')
        if (safeStyles) attributes.push(`style="${escapeHtml(safeStyles)}"`)
      } else if (['colspan', 'rowspan', 'scope', 'start', 'alt', 'width', 'height', 'span'].includes(name)) {
        attributes.push(`${name}="${escapeHtml(content)}"`)
      } else if (name === 'data-page-break' && ['before', 'after'].includes(content.toLocaleLowerCase('en-US'))) {
        attributes.push(`${name}="${content.toLocaleLowerCase('en-US')}"`)
      } else if (name === 'href' && /^(https?:|mailto:|\/(?!\/)|#)/i.test(content)) {
        attributes.push(`href="${escapeHtml(content)}"`)
      } else if (name === 'src' && /^(https?:\/\/|\/(?!\/)|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(content)) {
        attributes.push(`src="${escapeHtml(content)}"`)
      }
    }
    const attributeText = attributes.length ? ` ${attributes.join(' ')}` : ''
    return ['br', 'hr', 'img'].includes(tag)
      ? `<${tag}${attributeText}>`
      : `<${tag}${attributeText}>${children}</${tag}>`
  }
  return [...parsed.body.childNodes].map(sanitizeNode).join('')
}

function renderTemplateContent(
  html: string,
  values: Record<string, unknown>,
  fields: TemplateField[] = [],
  hideRequesterIdentity = false,
) {
  const valueByName = new Map(
    Object.entries(values).map(([name, value]) => [name.toLocaleLowerCase('id-ID'), value]),
  )
  const labelByName = new Map(fields.map(field => [field.name.toLocaleLowerCase('id-ID'), field.label]))
  const requesterFields = new Set([
    ...USER_TOKEN_NAMES,
    ...fields.filter(field => field.type === 'auto_user').map(field => field.name.toLocaleLowerCase('id-ID')),
  ])
  const sanitizedHtml=sanitizeTemplateHtml(html)
  const documentHtml=hideRequesterIdentity&&typeof DOMParser!=='undefined'
    ?stripRequesterIdentityBlocks(sanitizedHtml)
    :sanitizedHtml
  return documentHtml.replace(
    TOKEN_PATTERN,
    (_token, doubleName: string | undefined, singleName: string | undefined) => {
      const name = doubleName ?? singleName ?? ''
      const normalized = name.toLocaleLowerCase('id-ID')
      if (hideRequesterIdentity && requesterFields.has(normalized)) return ''
      const value = valueByName.get(normalized)
      if (
        normalized === 'skl_html'
        && values.template_source === 'graduation_skl'
        && typeof value === 'string'
      ) return sanitizeTemplateHtml(value)
      if (value !== undefined && value !== null && String(value).trim()) return escapeHtml(String(value))
      if (normalized === 'nomor_surat') return '[Menunggu Nomor dari Kepala TU]'
      if (OFFICE_TOKEN_NAMES.has(normalized)) return `[${labelByName.get(normalized) ?? name}]`
      return `[${labelByName.get(normalized) ?? name.replaceAll('_', ' ')}]`
    },
  )
}

function stripRequesterIdentityBlocks(html:string) {
  const parsed=new DOMParser().parseFromString(html,'text/html')
  parsed.body.querySelectorAll('p,li,tr').forEach(element=>{
    if(/(?:identitas\s+pengaju|(?:nama|nip|jabatan)\s+pengaju|pengaju\s*[:：])/i.test(element.textContent||'')){
      element.remove()
    }
  })
  return [...parsed.body.childNodes].map(node=>node instanceof Element?node.outerHTML:escapeHtml(node.textContent||'')).join('')
}

function makeLetterheadHtml(settings: SchoolSettings | null, slot: LetterheadSlot, logoPosition: LogoPosition) {
  if(logoPosition==='none')return ''
  const header = getSchoolLetterhead(settings, slot)
  const safeImageUrl = (url: string) => /^(?:https?:\/\/|\/(?!\/))/i.test(url) ? escapeHtml(url) : ''
  const fontStyle = (key: LetterheadFontSizeKey) => {
    const fontSize = getSchoolLetterheadFontSizeStyle(header, key)
    return fontSize ? ` style="font-size:${fontSize};white-space:normal"` : ''
  }
  return `<div class="letter-document-header kop-${header.layout} logo-${logoPosition}">
    <img class="province-logo" src="${safeImageUrl(header.province_logo_url)}" alt="">
    <div class="letter-document-heading">
      <p${fontStyle('government')}>PEMERINTAH PROVINSI SULAWESI SELATAN</p>
      <p${fontStyle('department')}>DINAS PENDIDIKAN</p>
      <h2${fontStyle('schoolName')}>${escapeHtml(header.school_name)}</h2>
      <p${fontStyle('address')}>${escapeHtml(header.letterhead)}</p>
    </div>
    ${header.layout === '2' ? `<img class="school-logo" src="${safeImageUrl(header.school_logo_url)}" alt="">` : ''}
    <div class="letter-document-rules"></div>
  </div>`
}

async function waitForPrintImages(root:ParentNode){
  await Promise.all(Array.from(root.querySelectorAll('img')).map(async image=>{
    if(!image.getAttribute('src')){image.remove();return}
    if(!image.complete){
      await new Promise<void>((resolve,reject)=>{
        const timer=window.setTimeout(()=>reject(new Error('Logo atau gambar surat gagal dimuat dalam waktu yang ditentukan.')),15000)
        const cleanup=()=>{
          window.clearTimeout(timer)
          image.removeEventListener('load',onLoad)
          image.removeEventListener('error',onError)
        }
        const onLoad=()=>{cleanup();resolve()}
        const onError=()=>{cleanup();reject(new Error('Logo atau gambar surat gagal dimuat.'))}
        image.addEventListener('load',onLoad,{once:true})
        image.addEventListener('error',onError,{once:true})
      })
    }
    if(image.naturalWidth===0)throw new Error('Logo atau gambar surat gagal dimuat.')
    try{await image.decode()}catch{throw new Error('Logo atau gambar surat gagal didekode untuk dicetak.')}
  }))
}

type PageBreakBoundary={element:HTMLElement;position:'before'|'after'}
function getPageBreakPositions(element:HTMLElement):('before'|'after')[]{
  const style=(element.getAttribute('style')||'').toLocaleLowerCase('en-US').replace(/\s+/g,'')
  const valueFor=(property:string)=>new RegExp(`(?:^|;)${property}:(?:always|page)(?:!important)?(?:;|$)`).test(style)
  const positions:('before'|'after')[]=[]
  const dataPosition=element.getAttribute('data-page-break')?.toLocaleLowerCase('en-US')
  if(dataPosition==='before'||valueFor('page-break-before')||valueFor('break-before'))positions.push('before')
  if(dataPosition==='after'||valueFor('page-break-after')||valueFor('break-after'))positions.push('after')
  return positions
}

function getPageBreakBoundaries(root:HTMLElement):PageBreakBoundary[]{
  const documentRef=root.ownerDocument
  const walker=documentRef.createTreeWalker(root,NodeFilter.SHOW_ELEMENT)
  const boundaries:PageBreakBoundary[]=[]
  let steps=0
  let boundaryLimitReached=false
  while(steps<MAX_SIGNATURE_WALK_STEPS){
    const node=walker.nextNode()
    if(!node)break
    steps+=1
    const element=node as HTMLElement
    for(const position of getPageBreakPositions(element)){
      if(boundaries.length>=MAX_PAGE_BREAK_BOUNDARIES){
        boundaryLimitReached=true
        break
      }
      boundaries.push({element,position})
    }
    if(boundaryLimitReached)break
  }
  if(steps>=MAX_SIGNATURE_WALK_STEPS)console.warn('Pemindaian batas halaman surat mencapai batas aman.')
  if(boundaryLimitReached)console.warn('Jumlah batas halaman surat melebihi batas aman.')
  return boundaries.sort((first,second)=>{
    const firstRange=documentRef.createRange()
    const secondRange=documentRef.createRange()
    if(first.position==='before')firstRange.setStartBefore(first.element)
    else firstRange.setStartAfter(first.element)
    if(second.position==='before')secondRange.setStartBefore(second.element)
    else secondRange.setStartAfter(second.element)
    firstRange.collapse(true)
    secondRange.collapse(true)
    return firstRange.compareBoundaryPoints(Range.START_TO_START,secondRange)
  })
}

function splitLetterElementAtPageBreaks(root:HTMLElement):HTMLElement[]{
  const boundaries=getPageBreakBoundaries(root)
  if(!boundaries.length)return [root.cloneNode(true) as HTMLElement]
  const documentRef=root.ownerDocument
  const pages:HTMLElement[]=[]
  let startBoundary:PageBreakBoundary|null=null
  const appendSegment=(endBoundary:PageBreakBoundary|null)=>{
    const range=documentRef.createRange()
    if(startBoundary){
      if(startBoundary.position==='before')range.setStartBefore(startBoundary.element)
      else range.setStartAfter(startBoundary.element)
    }else range.setStart(root,0)
    if(endBoundary){
      if(endBoundary.position==='before')range.setEndBefore(endBoundary.element)
      else range.setEndAfter(endBoundary.element)
    }else range.setEnd(root,root.childNodes.length)
    const fragment=range.cloneContents()
    if(!fragment.textContent?.trim()&&!fragment.querySelector('img,svg,canvas,hr,table'))return
    const page=root.cloneNode(false) as HTMLElement
    page.appendChild(fragment)
    pages.push(page)
  }
  boundaries.forEach(boundary=>{
    appendSegment(boundary)
    startBoundary=boundary
  })
  appendSegment(null)
  const watermark=root.querySelector('.letter-watermark')
  if(watermark)pages.slice(1).forEach(page=>page.prepend(watermark.cloneNode(true)))
  return pages.length?pages:[root.cloneNode(true) as HTMLElement]
}

function splitLetterHtmlAtPageBreaks(html:string):string[]{
  const root=document.createElement('div')
  root.innerHTML=html
  return splitLetterElementAtPageBreaks(root).map(page=>{
    page.querySelectorAll<HTMLElement>('*').forEach(element=>{
      const style=element.getAttribute('style')
      if(style){
        const cleanedStyle=style
          .replace(/(?:^|;)\s*(?:page-break-(?:before|after)|break-(?:before|after))\s*:\s*(?:always|page)(?:\s*!important)?(?=\s*(?:;|$))/gi,'')
          .replace(/;{2,}/g,';')
          .replace(/^\s*;|;\s*$/g,'')
          .trim()
        if(cleanedStyle)element.setAttribute('style',cleanedStyle)
        else element.removeAttribute('style')
      }
      element.removeAttribute('data-page-break')
      element.classList.remove('letter-page-break-before','letter-page-break-after')
    })
    return page.innerHTML
  })
}

function makeLetterDocumentHtml(header:string,html:string){
  return `${header}<article class="letter-template-body">${html}</article>`
}

function requestDocumentValues(request:LetterRequest, schoolSettings:SchoolSettings|null, signatories:LetterSignatory[]) {
  const issued = Array.isArray(request.letter_issued) ? request.letter_issued[0] : request.letter_issued
  const letterNumber=issued?.letter_number??request.form_data?.nomor_surat
  const issueDate=formatIssueDate(issued?.issue_date??request.form_data?.tanggal_terbit)
  const signerName=issued?.signer_name??request.form_data?.penandatangan
  const signerPosition=issued?.signer_position??request.form_data?.jabatan_penandatangan
  const signerNip=issued?.signer_nip??request.form_data?.nip_penandatangan
  const savedPrincipalName = request.form_data?.nama_kepala_sekolah
  const savedPrincipalNip = request.form_data?.nip_kepala_sekolah
  const savedBursarName = request.form_data?.nama_bendahara
  const savedBursarNip = request.form_data?.nip_bendahara
  const savedName = request.form_data?.nama
  const savedNip = request.form_data?.NIP ?? request.form_data?.nip
  const savedPosition = request.form_data?.jabatan
  const hasSubjectIdentity = typeof request.form_data?.subject_person_id === 'string'
    && (request.form_data?.subject_person_kind === 'student' || request.form_data?.subject_person_kind === 'teacher')
  return {
    ...(request.form_data ?? {}),
    nama: hasSubjectIdentity ? (typeof savedName === 'string' ? savedName : '') : request.requester_name,
    NIP: hasSubjectIdentity ? (typeof savedNip === 'string' ? savedNip : '') : request.requester_nip ?? '',
    nip: hasSubjectIdentity ? (typeof savedNip === 'string' ? savedNip : '') : request.requester_nip ?? '',
    jabatan: hasSubjectIdentity ? (typeof savedPosition === 'string' ? savedPosition : '') : request.requester_position ?? '',
    nama_sekolah: schoolProfileTokenValue('nama_sekolah', schoolSettings),
    npsn: schoolProfileTokenValue('npsn', schoolSettings),
    alamat_sekolah: schoolProfileTokenValue('alamat_sekolah', schoolSettings),
    nama_kepala_sekolah: typeof savedPrincipalName === 'string' && savedPrincipalName.trim()
      ? savedPrincipalName : schoolOfficerTokenValue('nama_kepala_sekolah', schoolSettings, signatories),
    nip_kepala_sekolah: typeof savedPrincipalNip === 'string' && savedPrincipalNip.trim()
      ? savedPrincipalNip : schoolOfficerTokenValue('nip_kepala_sekolah', schoolSettings, signatories),
    nama_bendahara: schoolOfficerTokenValue('nama_bendahara', schoolSettings, signatories)
      || (typeof savedBursarName === 'string' ? savedBursarName : ''),
    nip_bendahara: schoolOfficerTokenValue('nip_bendahara', schoolSettings, signatories)
      || (typeof savedBursarNip === 'string' ? savedBursarNip : ''),
    nomor_surat: letterNumber,
    letter_number: letterNumber,
    tanggal_terbit: issueDate,
    issue_date: issueDate,
    penandatangan: signerName,
    nama_penandatangan: signerName,
    signer_name: signerName,
    jabatan_penandatangan: signerPosition,
    posisi_penandatangan: signerPosition,
    signer_position: signerPosition,
    nip_penandatangan: signerNip,
    signer_nip: signerNip,
  }
}

function requestWantsPrincipalTte(request:LetterRequest) {
  return request.form_data?.request_tte_kepsek === true
}

function isGraduationSklTteRequest(request:LetterRequest) {
  return request.form_data?.template_source === 'graduation_skl'
    && requestWantsPrincipalTte(request)
}

type SignatureTextPoint = { node: Text; offset: number } | null
type SignatureTextLayout = { text: string; points: SignatureTextPoint[] }
type SignatureTextBudget = { remainingSteps: number; remainingText: number }

function getSignatureTextLayout(element:Element,budget:SignatureTextBudget):SignatureTextLayout|null {
  let text=''
  const points:SignatureTextPoint[]=[]
  const appendBreak=()=>{
    if(!text||text.endsWith('\n'))return
    if(budget.remainingText<=0)return
    budget.remainingText-=1
    text+='\n'
    points.push(null)
  }
  const blockTags=new Set(['DIV','LI','P','TD','TH','TR'])
  const stack:Array<Node|{lineBreak:true}>=[]
  for(let index=element.childNodes.length-1;index>=0;index-=1)stack.push(element.childNodes[index])
  while(stack.length){
    if(budget.remainingSteps<=0||budget.remainingText<=0)return null
    budget.remainingSteps-=1
    const node=stack.pop()
    if(!node)continue
    if(!('nodeType'in node)){
      appendBreak()
      continue
    }
    if(node.nodeType===Node.TEXT_NODE){
      const textNode=node as Text
      for(let offset=0;offset<textNode.data.length;offset+=1){
        if(budget.remainingText<=0)return null
        budget.remainingText-=1
        text+=textNode.data[offset]
        points.push({node:textNode,offset})
      }
      continue
    }
    if(!(node instanceof Element))continue
    if(node.tagName==='BR'){
      if(budget.remainingText<=0)return null
      budget.remainingText-=1
      text+='\n'
      points.push(null)
      continue
    }
    const isBlock=blockTags.has(node.tagName)
    if(isBlock)appendBreak()
    if(isBlock)stack.push({lineBreak:true})
    for(let index=node.childNodes.length-1;index>=0;index-=1)stack.push(node.childNodes[index])
  }
  return {text,points}
}

function signatureTextRange(element:Element,start:number,end:number) {
  const layout=getSignatureTextLayout(element,{remainingSteps:MAX_SIGNATURE_WALK_STEPS,remainingText:MAX_SIGNATURE_TEXT_LENGTH})
  if(!layout)return null
  const {points}=layout
  const first=points[start]
  const last=points[end-1]
  if(!first||!last)return null
  const range=element.ownerDocument.createRange()
  range.setStart(first.node,first.offset)
  range.setEnd(last.node,last.offset+1)
  return range
}

function wrapSignatureAnchor(element:Element,start:number,end:number,slotId:number,anchorType:'position'|'name') {
  const range=signatureTextRange(element,start,end)
  if(!range)return
  const anchor=element.ownerDocument.createElement('span')
  anchor.className=`letter-kepsek-tte-${anchorType}-anchor`
  anchor.dataset.tteSlotId=String(slotId)
  anchor.append(range.extractContents())
  range.insertNode(anchor)
}

function followsTembusanSection(element:Element,root:Element) {
  let current:Element|null=element
  let steps=0
  while(current&&current!==root&&steps<MAX_SIGNATURE_WALK_STEPS){
    steps+=1
    let sibling=current.previousSibling
    while(sibling&&steps<MAX_SIGNATURE_WALK_STEPS){
      steps+=1
      if(/(?:^|\n)\s*tembusan\b/i.test(sibling.textContent||''))return true
      sibling=sibling.previousSibling
    }
    current=current.parentElement
  }
  return Boolean(current&&current!==root)
}

function getPrincipalSignatureLayout(html:string,principalName:string):PrincipalSignatureLayout|null {
  const name=principalName.trim()
  if(html.length>MAX_SIGNATURE_HTML_LENGTH||typeof DOMParser==='undefined')return null
  const parsed=new DOMParser().parseFromString('','text/html')
  const root=parsed.createElement('div')
  root.innerHTML=html
  const normalizedName=name.toLocaleLowerCase('id-ID')
  const titleLinePattern=/^(?:(?:mengetahui)\s*[,.:]?\s*)?(?:kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)|pejabat\s+yang\s+memberi\s+perintah)\s*[,.:]?\s*$/i
  const candidates:PrincipalSignatureOccurrence[]=[]
  const candidateElements=Array.from(root.querySelectorAll('p,td,th,div,li,table,tbody,tr'))
  const pageBreaks=getPageBreakBoundaries(root)
  const directSignatureContainers=Array.from(root.querySelectorAll('td,th'))
    .filter(element=>/\bkepala\s+sekolah\b/i.test(element.textContent||''))
  for(const container of directSignatureContainers){
    const positionNode=Array.from(container.querySelectorAll('*'))
      .flatMap(element=>Array.from(element.childNodes))
      .find((node):node is Text=>node.nodeType===Node.TEXT_NODE
        &&/^kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)\s*[,.:]?\s*$/i.test(node.textContent?.trim()||''))
    if(!positionNode)continue
    const positionElement=(positionNode.parentElement?.closest('p,td,th,div,li,span') as HTMLElement|null)||positionNode.parentElement
    if(!positionElement)continue
    const nameCandidateNodes=Array.from(container.querySelectorAll('*'))
      .flatMap(element=>Array.from(element.childNodes))
      .filter((node):node is Text=>{
        if(node.nodeType!==Node.TEXT_NODE)return false
        const text=node.textContent?.trim()||''
        if(!text||/^kepala\s+sekolah\b|^nip\b|^mallawa\b|^[-—]\s*$/i.test(text))return false
        if(text===positionNode.textContent?.trim())return false
        return true
      })
    const nameNode=nameCandidateNodes.find(node=>{
      const text=node.textContent?.trim()||''
      return name?text.toLocaleLowerCase('id-ID').includes(name.toLocaleLowerCase('id-ID')):false
    })||nameCandidateNodes.find(node=>{
      const element=node.parentElement
      if(!element)return false
      const style=parsed.defaultView?.getComputedStyle(element)
      return style?.textDecoration?.includes('underline')
        ||style?.fontWeight==='bold'
        ||/^(?:bold|[7-9]\d\d)$/.test(style?.fontWeight||'')
    })||nameCandidateNodes.find(node=>{
      const text=node.textContent?.trim()||''
      return /[A-Za-z].*,/.test(text)
    })||nameCandidateNodes[0]
    if(!nameNode)continue
    const nameElement=(nameNode.parentElement?.closest('p,td,th,div,li,span') as HTMLElement|null)||nameNode.parentElement
    if(!nameElement)continue
    const positionText=positionNode.textContent||''
    const positionStart=positionText.search(/kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)/i)
    if(positionStart<0)continue
    const positionLength=positionText.slice(positionStart).trim().replace(/[,.:]$/,'').length
    const nameText=nameNode.textContent||''
    const nameStart=name
      ?nameText.toLocaleLowerCase('id-ID').indexOf(name.toLocaleLowerCase('id-ID'))
      :0
    const matchedNameLength=name&&nameStart>=0?name.length:nameText.trim().length
    const resolvedNameStart=nameStart>=0?nameStart:0
    const slotRange=parsed.createRange()
    slotRange.setStartBefore(container)
    slotRange.collapse(true)
    const page=1+pageBreaks.filter(boundary=>{
      const boundaryRange=parsed.createRange()
      if(boundary.position==='before')boundaryRange.setStartBefore(boundary.element)
      else boundaryRange.setStartAfter(boundary.element)
      boundaryRange.collapse(true)
      return boundaryRange.compareBoundaryPoints(Range.START_TO_START,slotRange)<=0
    }).length
    candidates.push({
      id:candidates.length+1,
      page,
      context:`Kepala Sekolah · ${nameText.trim()}`,
      element:nameElement,
      positionElement,
      nameElement,
      positionStart,
      positionEnd:positionStart+positionLength,
      start:resolvedNameStart,
      end:resolvedNameStart+matchedNameLength,
    })
  }
  const budget:SignatureTextBudget={remainingSteps:MAX_SIGNATURE_WALK_STEPS,remainingText:MAX_SIGNATURE_TEXT_LENGTH}
  const textNodeIds=new WeakMap<Text,number>()
  let nextTextNodeId=1
  const getTextNodeId=(node:Text)=>{
    const existing=textNodeIds.get(node)
    if(existing)return existing
    const id=nextTextNodeId++
    textNodeIds.set(node,id)
    return id
  }
  const candidateKeys=new Set<string>()
  let candidateCount=0
  const directPositionNodes=Array.from(root.querySelectorAll('p,td,th,div,li,span'))
    .flatMap(element=>Array.from(element.childNodes))
    .filter((node):node is Text=>node.nodeType===Node.TEXT_NODE
      &&/^kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)\s*[,.:]?\s*$/i.test(node.textContent?.trim()||''))
  for(const positionNode of directPositionNodes){
    const positionElement=(positionNode.parentElement?.closest('p,td,th,div,li,span') as HTMLElement|null)||positionNode.parentElement
    if(!positionElement)continue
    const container=(positionElement.closest('td,th') as HTMLElement|null)
      ||(positionElement.parentElement as HTMLElement|null)
    if(!container)continue
    const nameNode=Array.from(container.querySelectorAll('*'))
      .flatMap(element=>Array.from(element.childNodes))
      .filter((node):node is Text=>node.nodeType===Node.TEXT_NODE)
      .find(node=>{
        const text=node.textContent?.trim()||''
        if(!text||/^kepala\s+sekolah\b|^nip\b|^mallawa\b/i.test(text)||node===positionNode)return false
        const element=node.parentElement
        if(!element)return false
        const style=parsed.defaultView?.getComputedStyle(element)
        return style?.textDecoration?.includes('underline')
          ||style?.fontWeight==='bold'
          ||/^(?:bold|[7-9]\d\d)$/.test(style?.fontWeight||'')
          ||(name?text.toLocaleLowerCase('id-ID').includes(name.toLocaleLowerCase('id-ID')):false)
      })
    if(!nameNode)continue
    const nameText=nameNode.textContent||''
    const nameStart=name
      ?nameText.toLocaleLowerCase('id-ID').indexOf(name.toLocaleLowerCase('id-ID'))
      :0
    const nameLength=name&&nameStart>=0?name.length:nameText.trim().length
    if(nameStart<0&&name)continue
    const nameElement=(nameNode.parentElement?.closest('p,td,th,div,li,span') as HTMLElement|null)||nameNode.parentElement
    if(!nameElement)continue
    const positionText=positionNode.textContent||''
    const positionStart=positionText.search(/kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)/i)
    if(positionStart<0)continue
    const positionLength=positionText.slice(positionStart).trim().replace(/[,.:]$/,'').length
    const slotRange=parsed.createRange()
    slotRange.setStartBefore(container)
    slotRange.collapse(true)
    const page=1+pageBreaks.filter(boundary=>{
      const boundaryRange=parsed.createRange()
      if(boundary.position==='before')boundaryRange.setStartBefore(boundary.element)
      else boundaryRange.setStartAfter(boundary.element)
      boundaryRange.collapse(true)
      return boundaryRange.compareBoundaryPoints(Range.START_TO_START,slotRange)<=0
    }).length
    candidates.push({
      id:0,
      page,
      context:`Kepala Sekolah · ${nameText.trim()}`,
      element:nameElement,
      positionElement,
      nameElement,
      positionStart,
      positionEnd:positionStart+positionLength,
      start:nameStart,
      end:nameStart+nameLength,
    })
    candidateCount+=1
  }
  if(!candidates.length){
    const allTextNodes=Array.from(root.querySelectorAll('*'))
      .flatMap(element=>Array.from(element.childNodes))
      .filter((node):node is Text=>node.nodeType===Node.TEXT_NODE)
    for(const positionNode of allTextNodes){
      const positionText=positionNode.textContent?.trim()||''
      if(!/^kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)\s*[,.:]?\s*$/i.test(positionText))continue
      const positionElement=(positionNode.parentElement?.closest('td,th,p,div,li,span') as HTMLElement|null)||positionNode.parentElement
      if(!positionElement)continue
      const signatureContainer=(positionElement.closest('td,th') as HTMLElement|null)
        ||(positionElement.parentElement as HTMLElement|null)
      if(!signatureContainer)continue
      const nameNodes=Array.from(signatureContainer.querySelectorAll('*'))
        .flatMap(element=>Array.from(element.childNodes))
        .filter((node):node is Text=>node.nodeType===Node.TEXT_NODE)
      let nameNode=name&&nameNodes.find(node=>node.textContent?.toLocaleLowerCase('id-ID').includes(name.toLocaleLowerCase('id-ID')))
      if(!nameNode){
        nameNode=nameNodes.find(node=>{
          const text=node.textContent?.trim()||''
          if(!text||node===positionNode||/^mallawa\b|^nip\b|kepala\s+sekolah/i.test(text))return false
          const element=node.parentElement
          if(!element)return false
          const style=parsed.defaultView?.getComputedStyle(element)
          return style?.textDecoration?.includes('underline')
            ||style?.fontWeight==='bold'
            ||/^(?:bold|[7-9]\d\d)$/.test(style?.fontWeight||'')
        })
      }
      if(!nameNode)continue
      const nameText=nameNode.textContent||''
      const normalizedNameInNode=name&&nameText.toLocaleLowerCase('id-ID').includes(name.toLocaleLowerCase('id-ID'))
        ?name
        :nameText.trim()
      if(!normalizedNameInNode)continue
      const nameStart=nameText.toLocaleLowerCase('id-ID').indexOf(normalizedNameInNode.toLocaleLowerCase('id-ID'))
      const nameEnd=nameStart<0?nameText.length:nameStart+normalizedNameInNode.length
      const positionStart=(positionNode.textContent||'').search(/kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)/i)
      const positionEnd=positionStart<0?(positionNode.textContent||'').length:positionStart+((positionNode.textContent||'').slice(positionStart).trim().replace(/[,.:]$/,'').length)
      const nameElement=(nameNode.parentElement?.closest('td,th,p,div,li,span') as HTMLElement|null)||nameNode.parentElement
      if(!nameElement||nameStart<0)continue
      const slotRange=parsed.createRange()
      slotRange.setStartBefore(signatureContainer)
      slotRange.collapse(true)
      const page=1+pageBreaks.filter(boundary=>{
        const boundaryRange=parsed.createRange()
        if(boundary.position==='before')boundaryRange.setStartBefore(boundary.element)
        else boundaryRange.setStartAfter(boundary.element)
        boundaryRange.collapse(true)
        return boundaryRange.compareBoundaryPoints(Range.START_TO_START,slotRange)<=0
      }).length
      candidates.push({
        id:0,
        page,
        context:`Kepala Sekolah · ${normalizedNameInNode}`,
        element:nameElement,
        positionElement,
        nameElement,
        positionStart,
        positionEnd,
        start:nameStart,
        end:nameEnd,
      })
      candidateCount+=1
      if(candidateCount>=MAX_SIGNATURE_CANDIDATES)break
    }
  }
  for(const element of candidateElements){
    if(budget.remainingSteps<=0)return null
    budget.remainingSteps-=1
    const layout=getSignatureTextLayout(element,budget)
    if(!layout)return null
    const lowerText=layout.text.toLocaleLowerCase('id-ID')
    const titleLines:Array<{start:number;end:number;roleStart:number;roleEnd:number}>=[]
    let lineStart=0
    let lineCount=0
    while(lineStart<=layout.text.length&&lineCount<MAX_SIGNATURE_TEXT_LENGTH){
      lineCount+=1
      const lineBreak=layout.text.indexOf('\n',lineStart)
      const lineEnd=lineBreak<0?layout.text.length:lineBreak
      const line=layout.text.slice(lineStart,lineEnd)
      if(titleLinePattern.test(line.trim())){
        const roleStart=line.search(/(?:kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)|pejabat\s+yang\s+memberi\s+perintah)/i)
        if(roleStart>=0){
          const role=line.slice(roleStart).trim()
          titleLines.push({
            start:lineStart+roleStart,
            end:lineStart+roleStart+role.length,
            roleStart:lineStart+roleStart,
            roleEnd:lineStart+roleStart+role.length,
          })
        }
      }
      if(lineBreak<0)break
      lineStart=lineBreak+1
    }
    if(!titleLines.length)continue
    if(!name)continue
    let searchOffset=0
    let matchCount=0
    while(matchCount<MAX_SIGNATURE_CANDIDATES&&candidateCount<MAX_SIGNATURE_CANDIDATES){
      const start=lowerText.indexOf(normalizedName,searchOffset)
      if(start<0)break
      matchCount+=1
      const end=start+name.length
      searchOffset=end
      const nameLineStart=layout.text.lastIndexOf('\n',start-1)+1
      const nextLineBreak=layout.text.indexOf('\n',end)
      const nameLineEnd=nextLineBreak<0?layout.text.length:nextLineBreak
      const nameLine=layout.text.slice(nameLineStart,nameLineEnd)
      const nameRemainder=nameLine.toLocaleLowerCase('id-ID').replace(normalizedName,'').replace(/[\s.,:;()-]/g,'')
      if(nameRemainder)continue
      const title=titleLines.filter(line=>line.end<=start).pop()
      if(!title)continue
      const between=layout.text.slice(title.end,start)
      if(!between.includes('\n')||between.trim())continue
      if(followsTembusanSection(element,root))continue
      const beforeTitle=lowerText.slice(0,title.start)
      if(/yang bertanda tangan di\s*bawah ini/i.test(beforeTitle))continue
      if(/(?:^|\n)\s*tembusan\b/i.test(beforeTitle))continue
      const point=layout.points[start]
      const positionPoint=layout.points[title.roleStart]
      const nameEndPoint=layout.points[end-1]
      const positionEndPoint=layout.points[title.roleEnd-1]
      if(!point||!positionPoint||!nameEndPoint||!positionEndPoint)continue
      const candidateKey=[
        `${getTextNodeId(positionPoint.node)}:${positionPoint.offset}`,
        `${getTextNodeId(positionEndPoint.node)}:${positionEndPoint.offset+1}`,
        `${getTextNodeId(point.node)}:${point.offset}`,
        `${getTextNodeId(nameEndPoint.node)}:${nameEndPoint.offset+1}`,
      ].join('|')
      if(candidateKeys.has(candidateKey))continue
      candidateKeys.add(candidateKey)
      const compactText=layout.text.replace(/\s+/g,' ').trim()
      const compactNameStart=compactText.toLocaleLowerCase('id-ID').indexOf(normalizedName)
      const contextStart=Math.max(0,compactNameStart-55)
      const context=compactText.slice(contextStart,contextStart+Math.max(120,name.length+80)).trim()
      const slotRange=parsed.createRange()
      slotRange.setStartBefore(element)
      slotRange.collapse(true)
      const page=1+pageBreaks.filter(boundary=>{
        const boundaryRange=parsed.createRange()
        if(boundary.position==='before')boundaryRange.setStartBefore(boundary.element)
        else boundaryRange.setStartAfter(boundary.element)
        boundaryRange.collapse(true)
        return boundaryRange.compareBoundaryPoints(Range.START_TO_START,slotRange)<=0
      }).length
      candidates.push({
        id:0,page,context,element,
        positionElement:element,
        nameElement:element,
        positionStart:title.roleStart,positionEnd:title.roleEnd,
        start,end,
      })
      candidateCount+=1
    }
  }
  if(!candidates.length){
    const textNodes=Array.from(root.querySelectorAll('*'))
      .flatMap(element=>Array.from(element.childNodes))
      .filter((node):node is Text=>node.nodeType===Node.TEXT_NODE)
    const nameNode=textNodes.find(node=>node.textContent?.toLocaleLowerCase('id-ID').includes(normalizedName))
    const positionNode=textNodes.find(node=>/^kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)\s*[,.:]?\s*$/i.test(node.textContent?.trim()||''))
    if(nameNode&&positionNode){
      const nameElement=(nameNode.parentElement?.closest('p,td,th,div,li,span') as HTMLElement|null)||nameNode.parentElement
      const positionElement=(positionNode.parentElement?.closest('p,td,th,div,li,span') as HTMLElement|null)||positionNode.parentElement
      if(nameElement&&positionElement){
        const nameText=nameNode.textContent||''
        const nameStart=nameText.toLocaleLowerCase('id-ID').indexOf(normalizedName)
        const positionText=positionNode.textContent||''
        const positionStart=positionText.search(/kepala\s+(?:sekolah|upt|sman(?:\s+[a-z0-9.-]+)*)/i)
        if(nameStart>=0&&positionStart>=0){
          const nameEnd=nameStart+name.length
          const positionEnd=positionStart+(positionText.slice(positionStart).trim().replace(/[,.:]$/,'').length)
          const slotRange=parsed.createRange()
          slotRange.setStartBefore(nameElement)
          slotRange.collapse(true)
          const page=1+pageBreaks.filter(boundary=>{
            const boundaryRange=parsed.createRange()
            if(boundary.position==='before')boundaryRange.setStartBefore(boundary.element)
            else boundaryRange.setStartAfter(boundary.element)
            boundaryRange.collapse(true)
            return boundaryRange.compareBoundaryPoints(Range.START_TO_START,slotRange)<=0
          }).length
          candidates.push({
            id:0,
            page,
            context:`Kepala Sekolah · ${name}`,
            element:nameElement,
            positionElement,
            nameElement,
            positionStart,
            positionEnd,
            start:nameStart,
            end:nameEnd,
          })
        }
      }
    }
  }
  const uniqueCandidates=new Map<Element,PrincipalSignatureOccurrence>()
  for(const candidate of candidates){
    if(!uniqueCandidates.has(candidate.nameElement))uniqueCandidates.set(candidate.nameElement,candidate)
  }
  const occurrences=[...uniqueCandidates.values()]
  occurrences.sort((first,second)=>{
    if(first.element===second.element)return first.start-second.start
    return first.element.compareDocumentPosition(second.element)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1
  })
  occurrences.forEach((occurrence,index)=>{occurrence.id=index+1})
  return {root,occurrences}
}

function findPrincipalSignatureSlots(html:string,principalName:string):PrincipalSignatureSlot[] {
  return getPrincipalSignatureLayout(html,principalName)?.occurrences.map(({id,page,context})=>({id,page,context}))||[]
}

function renderPrincipalTteCodes(html:string,principalName:string,selectedSlotIds:number[]) {
  if(!selectedSlotIds.length||typeof DOMParser==='undefined')return html
  const layout=getPrincipalSignatureLayout(html,principalName)
  if(!layout)return html
  const {root,occurrences}=layout
  const parsed=root.ownerDocument
  const selectedIds=new Set(selectedSlotIds)
  const codeBySlot=new Map<number,string>()
  let codeIndex=0
  for(const occurrence of occurrences){
    if(selectedIds.has(occurrence.id)&&codeIndex<KEPSEK_TTE_CODES.length){
      codeBySlot.set(occurrence.id,KEPSEK_TTE_CODES[codeIndex])
      codeIndex+=1
    }
  }
  const mappedOccurrences=occurrences
    .filter(occurrence=>codeBySlot.has(occurrence.id))
    .sort((first,second)=>{
      if(first.element===second.element)return second.start-first.start
      return first.element.compareDocumentPosition(second.element)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1
    })
  for(const occurrence of mappedOccurrences){
    wrapSignatureAnchor(occurrence.nameElement,occurrence.start,occurrence.end,occurrence.id,'name')
    wrapSignatureAnchor(occurrence.positionElement,occurrence.positionStart,occurrence.positionEnd,occurrence.id,'position')
    let scope:HTMLElement|null=occurrence.positionElement as HTMLElement
    while(scope&&!scope.contains(occurrence.nameElement))scope=scope.parentElement
    if(!scope)scope=occurrence.nameElement as HTMLElement
    scope.classList.add('letter-kepsek-tte-scope')
    const code=parsed.createElement('span')
    code.className='letter-kepsek-tte-code'
    code.dataset.tteSlotId=String(occurrence.id)
    code.textContent=codeBySlot.get(occurrence.id)||''
    scope.append(code)
  }
  return root.innerHTML
}

function hasPrincipalTteAnchors(html:string) {
  if(typeof DOMParser==='undefined')return false
  const parsed=new DOMParser().parseFromString(html,'text/html')
  const codes=Array.from(parsed.querySelectorAll<HTMLElement>('.letter-kepsek-tte-code'))
  return codes.length>0&&codes.every(code=>{
    const slotId=code.dataset.tteSlotId
    if(!slotId||!/^\d+$/.test(slotId))return false
    return Boolean(
      parsed.querySelector(`.letter-kepsek-tte-position-anchor[data-tte-slot-id="${slotId}"]`)
      &&parsed.querySelector(`.letter-kepsek-tte-name-anchor[data-tte-slot-id="${slotId}"]`),
    )
  })
}

function stripPrincipalTteMarkup(html:string) {
  if(typeof DOMParser==='undefined')return html
  const parsed=new DOMParser().parseFromString(html,'text/html')
  parsed.querySelectorAll('.letter-kepsek-tte-code').forEach(code=>code.remove())
  parsed.querySelectorAll('.letter-kepsek-tte-position-anchor,.letter-kepsek-tte-name-anchor,.letter-kepsek-tte-signature').forEach(anchor=>{
    const parent=anchor.parentNode
    if(!parent)return
    while(anchor.firstChild)parent.insertBefore(anchor.firstChild,anchor)
    anchor.remove()
  })
  parsed.querySelectorAll('.letter-kepsek-tte-scope').forEach(scope=>scope.classList.remove('letter-kepsek-tte-scope'))
  return parsed.body.innerHTML
}

function positionPrincipalTteCodes(root:ParentNode) {
  root.querySelectorAll<HTMLElement>('.letter-kepsek-tte-code').forEach(code=>{
    const slotId=code.dataset.tteSlotId
    if(!slotId||!/^\d+$/.test(slotId))return
    const positionAnchor=root.querySelector<HTMLElement>(`.letter-kepsek-tte-position-anchor[data-tte-slot-id="${slotId}"]`)
    const nameAnchor=root.querySelector<HTMLElement>(`.letter-kepsek-tte-name-anchor[data-tte-slot-id="${slotId}"]`)
    if(!positionAnchor||!nameAnchor)return
    let scope=positionAnchor.closest<HTMLElement>('.letter-kepsek-tte-scope')
    if(!scope||!scope.contains(nameAnchor)){
      scope=positionAnchor
      while(scope&&!scope.contains(nameAnchor))scope=scope.parentElement
    }
    if(!scope)return
    if(code.parentElement!==scope)scope.append(code)
    if(scope.ownerDocument.defaultView?.getComputedStyle(scope).position==='static')scope.style.position='relative'
    const textLines=(anchor:HTMLElement)=>{
      const range=anchor.ownerDocument.createRange()
      range.selectNodeContents(anchor)
      const lines:Array<{left:number;right:number;top:number;bottom:number}>=[]
      for(const rect of Array.from(range.getClientRects())){
        if(!rect.width||!rect.height)continue
        const line=lines.find(candidate=>Math.abs(candidate.top-rect.top)<1)
        if(line){
          line.left=Math.min(line.left,rect.left)
          line.right=Math.max(line.right,rect.right)
          line.top=Math.min(line.top,rect.top)
          line.bottom=Math.max(line.bottom,rect.bottom)
        }else{
          lines.push({left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom})
        }
      }
      return lines.sort((first,second)=>first.top-second.top)
    }
    const positionLines=textLines(positionAnchor)
    const nameLines=textLines(nameAnchor)
    const positionLine=positionLines[positionLines.length-1]
    const nameLine=nameLines[0]
    if(!positionLine||!nameLine)return
    const scopeRect=scope.getBoundingClientRect()
    const scaleX=scope.offsetWidth?scopeRect.width/scope.offsetWidth:1
    const scaleY=scope.offsetHeight?scopeRect.height/scope.offsetHeight:scaleX
    if(!scopeRect.width||!scopeRect.height||!scaleX||!scaleY)return
    const horizontalCenter=(positionLine.left+positionLine.right+nameLine.left+nameLine.right)/4
    const verticalCenter=nameLine.top>positionLine.bottom
      ?(positionLine.bottom+nameLine.top)/2
      :(positionLine.top+positionLine.bottom+nameLine.top+nameLine.bottom)/4
    code.style.left=`${(horizontalCenter-scopeRect.left-scope.clientLeft*scaleX)/scaleX}px`
    code.style.top=`${(verticalCenter-scopeRect.top-scope.clientTop*scaleY)/scaleY}px`
    code.dataset.positioned='true'
  })
}

function normalizePaperSize(value: unknown): PaperSize {
  return value === 'F4' ? 'F4' : 'A4'
}

function normalizePageMargins(value?: Partial<PageMarginsMm> | null): PageMarginsMm {
  const normalize = (margin: number | undefined, fallback: number) =>
    Number.isFinite(margin) ? Math.min(80, Math.max(0, margin!)) : fallback
  return {
    top: normalize(value?.top,18),
    right: normalize(value?.right,17),
    bottom: normalize(value?.bottom,18),
    left: normalize(value?.left,17),
  }
}

const WORD_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

function wordChild(parent: Element | Document | null, name: string) {
  if (!parent) return null
  return Array.from(parent.children).find(child => child.localName === name) ?? null
}

function wordChildren(parent: Element, name: string) {
  return Array.from(parent.children).filter(child => child.localName === name)
}

function wordValue(element: Element | null, name: string) {
  return element?.getAttributeNS(WORD_NAMESPACE, name)
    || element?.getAttribute(`w:${name}`)
    || ''
}

function wordTwips(value: string) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? `${parsed / 20}pt` : ''
}

function wordHasEnabledProperty(element: Element | null, localName: string) {
  const property = wordChild(element ?? document.createElement('span'), localName)
  return Boolean(property) && !['0', 'false', 'off', 'none'].includes(wordValue(property, 'val').toLocaleLowerCase('en-US'))
}

function parseDocxTemplateXml(documentXml: string, stylesXml: string | null) {
  const parsedDocument = new DOMParser().parseFromString(documentXml, 'application/xml')
  if (parsedDocument.querySelector('parsererror')) throw new Error('Struktur XML DOCX tidak valid.')
  const parsedStyles = stylesXml
    ? new DOMParser().parseFromString(stylesXml, 'application/xml')
    : null
  if (parsedStyles?.querySelector('parsererror')) throw new Error('Struktur styles.xml DOCX tidak valid.')
  const styles = new Map<string, Element>()
  Array.from(parsedStyles?.getElementsByTagNameNS(WORD_NAMESPACE, 'style') ?? []).forEach(style => {
    const id = wordValue(style, 'styleId')
    if (id) styles.set(id, style)
  })
  const styleChain = (styleId: string, type: 'paragraph' | 'character') => {
    const result: Element[] = []
    const visited = new Set<string>()
    let current = styleId
    while (current && !visited.has(current)) {
      visited.add(current)
      const style = styles.get(current)
      if (!style || wordValue(style, 'type') !== type) break
      result.unshift(style)
      current = wordValue(wordChild(style, 'basedOn'), 'val')
    }
    return result
  }
  const chainProperties = (chain: Element[], name: string) =>
    chain.map(style => wordChild(style, name)).filter((item): item is Element => Boolean(item))
  const body = parsedDocument.getElementsByTagNameNS(WORD_NAMESPACE, 'body')[0]
  if (!body) throw new Error('DOCX tidak memiliki elemen body.')
  const sectionList = parsedDocument.getElementsByTagNameNS(WORD_NAMESPACE, 'sectPr')
  const bodySection = sectionList.length ? sectionList[sectionList.length - 1] : wordChild(body, 'sectPr')
  const pageSize = wordChild(bodySection, 'pgSz')
  const pageMargins = wordChild(bodySection, 'pgMar')
  const pageWidthMm = Number(wordValue(pageSize, 'w')) / 1440 * 25.4
  const pageHeightMm = Number(wordValue(pageSize, 'h')) / 1440 * 25.4
  const marginsMm = normalizePageMargins({
    top: wordValue(pageMargins, 'top') ? Number(wordValue(pageMargins, 'top')) / 1440 * 25.4 : undefined,
    right: wordValue(pageMargins, 'right') ? Number(wordValue(pageMargins, 'right')) / 1440 * 25.4 : undefined,
    bottom: wordValue(pageMargins, 'bottom') ? Number(wordValue(pageMargins, 'bottom')) / 1440 * 25.4 : undefined,
    left: wordValue(pageMargins, 'left') ? Number(wordValue(pageMargins, 'left')) / 1440 * 25.4 : undefined,
  })
  const isF4 = Math.abs(pageWidthMm - 215) < 3 && Math.abs(pageHeightMm - 330) < 4
    || Math.abs(pageHeightMm - 215) < 3 && Math.abs(pageWidthMm - 330) < 4
  const paperSize: PaperSize = isF4 ? 'F4' : 'A4'

  const paragraphStyle = (paragraph: Element, properties: Element[], tabs: number[]) => {
    const pPr = wordChild(paragraph, 'pPr')
    const styleId = wordValue(wordChild(pPr, 'pStyle'), 'val')
    const inherited = chainProperties(styleChain(styleId, 'paragraph'), 'pPr')
    const lookup = (localName: string, attribute: string) => {
      const direct = wordValue(wordChild(pPr, localName), attribute)
      if (direct) return direct
      for (let index = inherited.length - 1; index >= 0; index -= 1) {
        const value = wordValue(wordChild(inherited[index], localName), attribute)
        if (value) return value
      }
      return ''
    }
    const style: string[] = []
    const alignment = lookup('jc', 'val')
    const alignments: Record<string, string> = { both: 'justify', distribute: 'justify', start: 'left', end: 'right' }
    if (alignment) style.push(`text-align:${alignments[alignment] || alignment}`)
    for (const [attribute, property] of [['left', 'margin-left'], ['right', 'margin-right']] as const) {
      const value = lookup('ind', attribute)
      if (value) style.push(`${property}:${wordTwips(value)}`)
    }
    const firstLine = lookup('ind', 'firstLine')
    const hanging = lookup('ind', 'hanging')
    if (firstLine) style.push(`text-indent:${wordTwips(firstLine)}`)
    if (hanging) style.push(`text-indent:-${wordTwips(hanging)}`)
    const spacing = wordChild(pPr, 'spacing')
    const before = wordValue(spacing, 'before') || lookup('spacing', 'before')
    const after = wordValue(spacing, 'after') || lookup('spacing', 'after')
    const line = wordValue(spacing, 'line') || lookup('spacing', 'line')
    if (before) style.push(`margin-top:${wordTwips(before)}`)
    if (after) style.push(`margin-bottom:${wordTwips(after)}`)
    if (line) {
      const lineValue = Number(line)
      const rule = wordValue(spacing, 'lineRule') || lookup('spacing', 'lineRule')
      if (Number.isFinite(lineValue)) style.push(`line-height:${rule === 'exact' ? `${lineValue / 20}pt` : String(lineValue / 240)}`)
    }
    const tabProperties = wordChild(pPr, 'tabs')
    const positions = wordChildren(tabProperties ?? document.createElement('span'), 'tab')
      .map(tab => Number(wordValue(tab, 'pos')))
      .filter(position => Number.isFinite(position) && position > 0)
      .sort((first, second) => first - second)
    tabs.splice(0, tabs.length, ...positions)
    if (tabs.length) style.push(`tab-size:${Math.max(1, Math.round(tabs[0] / 360))}`)
    const spacingStyle = properties.map(property => property.getAttribute('style') || '').filter(Boolean)
    style.push(...spacingStyle)
    return style.join(';')
  }

  const runStyle = (run: Element, paragraphStyleId: string) => {
    const rPr = wordChild(run, 'rPr')
    const runStyleId = wordValue(wordChild(rPr, 'rStyle'), 'val')
    const inherited = [
      ...chainProperties(styleChain(paragraphStyleId, 'paragraph'), 'rPr'),
      ...chainProperties(styleChain(runStyleId, 'character'), 'rPr'),
    ]
    const style: string[] = []
    const values = (name: string, attribute: string) => {
      const direct = wordValue(wordChild(rPr, name), attribute)
      if (direct) return direct
      for (let index = inherited.length - 1; index >= 0; index -= 1) {
        const value = wordValue(wordChild(inherited[index], name), attribute)
        if (value) return value
      }
      return ''
    }
    const size = values('sz', 'val')
    if (size && Number.isFinite(Number(size))) style.push(`font-size:${Number(size) / 2}pt`)
    const font = values('rFonts', 'ascii') || values('rFonts', 'hAnsi')
    if (font) style.push(`font-family:${font.replace(/[^a-zA-Z0-9 ,_-]/g, '')}`)
    const color = values('color', 'val')
    if (/^[0-9a-f]{6}$/i.test(color)) style.push(`color:#${color}`)
    if (wordChild(rPr, 'b')
      ? wordHasEnabledProperty(rPr, 'b')
      : inherited.some(item => wordHasEnabledProperty(item, 'b'))) style.push('font-weight:bold')
    if (wordChild(rPr, 'i')
      ? wordHasEnabledProperty(rPr, 'i')
      : inherited.some(item => wordHasEnabledProperty(item, 'i'))) style.push('font-style:italic')
    const underline = values('u', 'val')
    if (wordChild(rPr, 'u') && underline !== 'none') style.push('text-decoration:underline')
    if (wordHasEnabledProperty(rPr, 'strike')) style.push('text-decoration:line-through')
    return style.join(';')
  }

  const renderParagraph = (paragraph: Element) => {
    const pPr = wordChild(paragraph, 'pPr')
    const styleId = wordValue(wordChild(pPr, 'pStyle'), 'val')
    const tabs: number[] = []
    const style = paragraphStyle(paragraph, [], tabs)
    const segments = ['']
    const visit = (node: Element) => {
      if (node.localName === 'r') {
        Array.from(node.children).forEach(child => {
          if (child.localName === 'tab') segments.push('')
          else if (child.localName === 't' || child.localName === 'delText') {
            const text = escapeHtml(child.textContent ?? '')
            segments[segments.length - 1] += `<span${runStyle(node, styleId) ? ` style="${escapeHtml(runStyle(node, styleId))}"` : ''}>${text}</span>`
          } else if (child.localName === 'br' || child.localName === 'cr') {
            segments[segments.length - 1] += wordValue(child, 'type') === 'page' ? '<br data-page-break="after">' : '<br>'
          }
        })
        return
      }
      if (node.localName === 'hyperlink' || node.localName === 'smartTag' || node.localName === 'sdt') {
        Array.from(node.children).forEach(visit)
      }
    }
    Array.from(paragraph.children).forEach(visit)
    if (segments.length === 1) return `<p${style ? ` style="${escapeHtml(style)}"` : ''}>${segments[0] || '<br>'}</p>`
    const columns = segments.map((_, index) => {
      const position = tabs[index]
      return position ? `${position / 20}pt` : '1fr'
    }).join(' ')
    const cells = segments.map(segment => `<div>${segment}</div>`).join('')
    return `<div style="display:grid;grid-template-columns:${columns};${style}">${cells}</div>`
  }

  const renderTable = (table: Element): string => {
    const tableProperties = wordChild(table, 'tblPr')
    const width = wordChild(tableProperties, 'tblW')
    const widthValue = Number(wordValue(width, 'w'))
    const widthType = wordValue(width, 'type')
    const tableWidth = widthType === 'pct' && Number.isFinite(widthValue)
      ? `${widthValue / 50}%`
      : widthType === 'dxa' && Number.isFinite(widthValue) ? wordTwips(String(widthValue)) : '100%'
    const gridWidths = wordChildren(wordChild(table, 'tblGrid') ?? document.createElement('span'), 'gridCol')
      .map(column => Number(wordValue(column, 'w')))
    const borderProperties = wordChild(tableProperties, 'tblBorders')
    const hasBorders = borderProperties && wordChildren(borderProperties, 'top').concat(
      wordChildren(borderProperties, 'bottom'), wordChildren(borderProperties, 'left'),
      wordChildren(borderProperties, 'right'), wordChildren(borderProperties, 'insideH'),
      wordChildren(borderProperties, 'insideV'),
    ).some(border => wordValue(border, 'val') !== 'nil' && wordValue(border, 'val') !== 'none')
    const columns = gridWidths.length
      ? `<colgroup>${gridWidths.map(column => `<col style="width:${wordTwips(String(column))}">`).join('')}</colgroup>`
      : ''
    const rows = wordChildren(table, 'tr').map(row => {
      const cells = wordChildren(row, 'tc').map(cell => {
        const cellProperties = wordChild(cell, 'tcPr')
        const cellWidth = wordChild(cellProperties, 'tcW')
        const cellWidthValue = Number(wordValue(cellWidth, 'w'))
        const cellSpan = Number(wordValue(wordChild(cellProperties, 'gridSpan'), 'val'))
        const cellStyle = [
          cellWidthValue > 0 ? `width:${wordTwips(String(cellWidthValue))}` : '',
          'vertical-align:top',
          `border:${hasBorders ? '1px solid #000' : '0'}`
        ].filter(Boolean).join(';')
        const content = Array.from(cell.children).map(child => child.localName === 'p'
          ? renderParagraph(child)
          : child.localName === 'tbl' ? renderTable(child) : '').join('')
        return `<td${cellSpan > 1 ? ` colspan="${cellSpan}"` : ''}${cellStyle ? ` style="${cellStyle}"` : ''}>${content || '<p><br></p>'}</td>`
      }).join('')
      return `<tr>${cells}</tr>`
    }).join('')
    const tableIndent = wordValue(wordChild(tableProperties, 'tblInd'), 'w')
    const tableStyle = [
      `width:${tableWidth}`,
      'table-layout:fixed',
      'border-collapse:collapse',
      tableIndent ? `margin-left:${wordTwips(tableIndent)}` : '',
      `border:${hasBorders ? '1px solid #000' : '0'}`
    ].filter(Boolean).join(';')
    return `<table style="${tableStyle}">${columns}<tbody>${rows}</tbody></table>`
  }

  const content = Array.from(body.children).map(child => {
    if (child.localName === 'p') return renderParagraph(child)
    if (child.localName === 'tbl') return renderTable(child)
    return ''
  }).join('')
  return { html: content, paperSize, marginsMm }
}

function isLetterRole(value: unknown): value is LetterRole {
  return typeof value === 'string' && Object.hasOwn(roleLabels, value)
}

type RequesterIdentity = { full_name?: string | null; nip?: string | null; position?: string | null }
function isRequesterIdentity(value: unknown): value is RequesterIdentity {
  return typeof value === 'object' && value !== null
    && ('full_name' in value || 'nip' in value || 'position' in value)
}

function personFieldType(field: TemplateField): 'student' | 'teacher' | null {
  if (field.type === 'student' || field.type === 'teacher') return field.type
  const key = `${field.name} ${field.label}`.toLocaleLowerCase('id-ID')
  if (/(siswa|student|nisn)/.test(key)) return 'student'
  if (/(guru|teacher|nip|assigned_name)/.test(key)) return 'teacher'
  return null
}

const nav: NavItem[] = [
  { label: 'Dashboard', icon: LayoutDashboard, key: 'dashboard' },
  { label: 'Ajukan Surat', icon: FilePlus2, key: 'create' },
  { label: 'Pengajuan Surat', icon: Files, key: 'requests' },
  { label: 'Persetujuan Surat', icon: ClipboardCheck, key: 'approvals' },
  { label: 'Surat Terbit', icon: Send, key: 'issued' },
  { label: 'Arsip Digital', icon: Archive, key: 'archive' },
  { label: 'Surat Masuk', icon: Inbox, key: 'incoming' },
  { label: 'Surat Keluar', icon: Mail, key: 'outgoing' },
  { label: 'Disposisi', icon: BookOpen, key: 'dispositions' },
  { label: 'Buku Agenda', icon: BookOpen, key: 'agenda' },
  { label: 'Format Surat', icon: FileText, key: 'templates' },
]
const roleLabels: Record<LetterRole, string> = { administrator:'Administrator Super App', operator:'Operator Persuratan', guru_staf:'Guru / Tendik / Guru BK', pemohon:'Siswa', staf_tu:'Staf Tata Usaha', kepala_tu:'Kepala Tata Usaha', kepala_sekolah:'Kepala Sekolah', bendahara:'Bendahara' }
const rolePageAccess: Record<LetterRole, Page[]> = {
  administrator:nav.map(item=>item.key),
  operator:['dashboard','create','requests','issued','archive','incoming','outgoing','dispositions','agenda','templates'],
  kepala_tu:['dashboard','create','requests','approvals','issued','archive','incoming','outgoing','dispositions','agenda','templates'],
  staf_tu:['dashboard','create','requests','approvals','issued','archive','incoming','outgoing','dispositions','agenda','templates'],
  kepala_sekolah:['dashboard','create','requests','approvals','issued','archive','dispositions','agenda'],
  guru_staf:['dashboard','create','requests','issued','archive','agenda'],
  pemohon:['dashboard','requests','issued','archive'],
  bendahara:['dashboard','create','requests','issued','archive']
}
const statusLabels: Record<LetterStatus, string> = { draft:'Draft', submitted:'Diajukan', in_review:'Dalam Pemeriksaan', revision:'Perlu Revisi', resubmitted:'Diajukan Ulang', approved:'Disetujui', awaiting_number:'Menunggu Nomor', issued:'Diterbitkan', rejected:'Ditolak', archived:'Diarsipkan' }
const dispositionStatusLabels: Record<DispositionStatus,string> = { assigned:'Ditugaskan', in_progress:'Sedang ditindaklanjuti', completed:'Selesai' }
const pageDescriptions: Record<Page, string> = {
  dashboard:'Ringkasan proses surat dan aktivitas terbaru sekolah.',
  create:'Mulai pengajuan baru dengan format surat yang tersedia.',
  requests:'Lacak status pengajuan dan tindak lanjuti draf.',
  approvals:'Tinjau dan berikan keputusan untuk surat yang masuk.',
  issued:'Temukan surat yang sudah memperoleh nomor resmi.',
  archive:'Dokumen surat terbit yang tersimpan sebagai arsip.',
  incoming:'Catat dan pantau surat yang diterima sekolah.',
  outgoing:'Pantau surat keluar yang dicatat melalui sistem.',
  dispositions:'Lihat tindak lanjut dan disposisi surat.',
  templates:'Kelola format yang digunakan pada pengajuan surat.',
  agenda:'Rekap surat masuk dan keluar berdasarkan tanggal dan kategori.',
}
export default function LettersApp({onBack,currentUser,initialStudentPrefill,onStudentPrefillHandled}: {
  onBack?: () => void;
  currentUser?: CurrentUser | null;
  initialStudentPrefill?: StudentLetterPrefill | null;
  onStudentPrefillHandled?: () => void;
}){
  const { currentUser: contextUser, schoolSettings } = useSchoolContext()
  const person = contextUser ?? currentUser ?? null
  const [session,setSession]=useState<Session | null>(null), [role,setRole]=useState<LetterRole | null>(null)
  const [page,setPage]=useState<Page>('dashboard')
  const [letterheadSlot,setLetterheadSlot]=useState<LetterheadSlot>('1')
  const [logoPosition,setLogoPosition]=useState<LogoPosition>('top')
  const [loading,setLoading]=useState(true), [sessionReady,setSessionReady]=useState(false), [busy,setBusy]=useState(false), [error,setError]=useState('')
  const [expiryClock,setExpiryClock]=useState(()=>Date.now())
  const [printing,setPrinting]=useState(false)
  const [requests,setRequests]=useState<LetterRequest[]>([]), [templates,setTemplates]=useState<LetterTemplate[]>([]), [incoming,setIncoming]=useState<IncomingLetter[]>([]), [outgoing,setOutgoing]=useState<OutgoingLetter[]>([])
  const [dispositions,setDispositions]=useState<LetterDisposition[]>([])
  const [dispositionAssignees,setDispositionAssignees]=useState<DispositionAssignee[]>([])
  const [dispositionDraft,setDispositionDraft]=useState({incoming_id:'',assigned_to:'',instruction:'',due_date:''})
  const [dispositionEdits,setDispositionEdits]=useState<Record<string,{status:DispositionStatus;follow_up_note:string}>>({})
  const [categories,setCategories]=useState<LetterCategory[]>([])
  const [signatories,setSignatories]=useState<LetterSignatory[]>([])
  const [notifications,setNotifications]=useState<LetterNotification[]>([]), [search,setSearch]=useState(''), [toast,setToast]=useState('')
  const [agendaMonth,setAgendaMonth]=useState(String(new Date().getMonth()+1))
  const [agendaYear,setAgendaYear]=useState(String(new Date().getFullYear()))
  const [agendaCategory,setAgendaCategory]=useState('all')
  useAutoDismissMessage(toast,setToast)
  const [modal,setModal]=useState<LetterModal>(null), [form,setForm]=useState<LetterForm>({})
  const [templateFields,setTemplateFields]=useState<TemplateField[]>([])
  const [editingTemplateId,setEditingTemplateId]=useState<string|null>(null)
  const [templateSourceFilePath,setTemplateSourceFilePath]=useState('')
  const [tokenDraft,setTokenDraft]=useState('')
  const [requestDraftId,setRequestDraftId]=useState<string|null>(null)
  const [previewRequest,setPreviewRequest]=useState<LetterRequest|null>(null)
  const [printTarget,setPrintTarget]=useState<LetterDocumentMarkup|null>(null)
  const [reviewRequest,setReviewRequest]=useState<LetterRequest|null>(null)
  const [reviewDecision,setReviewDecision]=useState<'approved'|'revision'|'rejected'>('revision')
  const [reviewNote,setReviewNote]=useState('')
  const [issueRequest,setIssueRequest]=useState<LetterRequest|null>(null)
  const [issueForm,setIssueForm]=useState<IssueForm>({letter_number:'',issue_date:formatIssueDate(getLocalDateIso()),signer_name:'',signer_position:'Kepala Sekolah',signer_nip:'',ktu_fields:{}})
  const [profileReady,setProfileReady]=useState(false)
  const templateHtmlRef=useRef<HTMLTextAreaElement>(null)
  const printPortalRef=useRef<HTMLDivElement>(null)
  const [selectedTemplate,setSelectedTemplate]=useState('')
  const [requestScope,setRequestScope]=useState<'all'|'mine'>('all')
  const [approvalQueueFilter,setApprovalQueueFilter]=useState<'all'|'skl_tte'>('all')
  const [selectedSklTteRequestIds,setSelectedSklTteRequestIds]=useState<string[]>([])
  const [requestData,setRequestData]=useState<LetterForm>({})
  const [requestTteKepsek,setRequestTteKepsek]=useState(false)
  const [selectedTteSlots,setSelectedTteSlots]=useState<number[]>([])
  const [personFields,setPersonFields]=useState<Record<string,PersonOption>>({})
  const [myName,setMyName]=useState('')
  const [myNip,setMyNip]=useState('')
  const [myPosition,setMyPosition]=useState('')
  const [selfSubject,setSelfSubject]=useState<LetterSubjectProfile|null>(null)
  const [selectedSubject,setSelectedSubject]=useState<LetterSubjectProfile|null>(null)
  const [requestSubjectIdentity,setRequestSubjectIdentity]=useState<{id:string;kind:'student'|'teacher';fullName:string}|null>(null)
  const [subjectSearch,setSubjectSearch]=useState('')
  const [subjectOptions,setSubjectOptions]=useState<LetterSubjectProfile[]>([])
  const [subjectError,setSubjectError]=useState('')
  const [subjectLoading,setSubjectLoading]=useState(false)
  const loadRequestRef=useRef<{userId:string|null;generation:number;promise:Promise<void>|null}>({userId:null,generation:0,promise:null})
  const lastAutoRefreshAt=useRef(0)
  const loadedUserIdRef=useRef<string|null>(null)
  const cleanupAttemptedUserRef=useRef<string|null>(null)
  const isAdmin=role==='administrator'
  const isPrincipalTteManager=role==='kepala_tu'||isAdmin
  const canManageTemplates=isAdmin||role==='operator'
  const canManageDispositions=isAdmin||role==='operator'||role==='kepala_tu'||role==='kepala_sekolah'
  const activeTemplates=templates.filter(template=>template.is_active!==false)
  const canUseAllTemplates=role==='administrator'||role==='operator'||role==='kepala_tu'||role==='staf_tu'
  const requestableTemplates=activeTemplates.filter(template=>canUseAllTemplates||template.available_to_teacher!==false)
  const rolePermissionError=/permission denied for table\s+letter_user_roles/i.test(error)
  const sessionRateLimitError=/\b429\b|rate limit|membatasi pembaruan sesi/i.test(error)
  const roleSourceMigrationError=/letter_current_role|could not find the function/i.test(error)
  const visibleNav=role ? nav.filter((item)=>rolePageAccess[role].includes(item.key)) : []
  const canSearchLetterSubjects=Boolean(role
    &&['administrator','operator','staf_tu','kepala_tu','kepala_sekolah'].includes(role)
    ||role==='guru_staf'&&person?.role==='guru_bk')

  useEffect(()=>{
    if(!initialStudentPrefill||loading||error)return
    const timerId=window.setTimeout(()=>{
      if(!initialStudentPrefill)return
      setSelectedSubject(null)
      setRequestSubjectIdentity(null)
      const template=templates.find(item=>/panggilan/i.test(item.name))
      const subject=`Surat Panggilan Orang Tua/Wali - ${initialStudentPrefill.full_name}`
      setPage('create')
      setForm(previous=>({...previous,subject}))
      if(!template){
        setSelectedTemplate('')
        setRequestData({})
        setPersonFields({})
        setToast('Format Surat Panggilan belum tersedia. Hubungi Operator Persuratan agar template dapat digunakan.')
        onStudentPrefillHandled?.()
        return
      }
      const studentOption:PersonOption={
        id:initialStudentPrefill.id,
        type:'student',
        full_name:initialStudentPrefill.full_name,
        identifier:initialStudentPrefill.nisn,
        class_id:initialStudentPrefill.class_id,
        class_name:initialStudentPrefill.class_name,
        profile_id:null
      }
      const data:LetterForm={}
      const people:Record<string,PersonOption>={}
      for(const field of template.fields_schema){
        const fieldKey=`${field.name} ${field.label}`.toLocaleLowerCase('id-ID')
        if(personFieldType(field)==='student'){
          people[field.name]=studentOption
          data[field.name]=studentOption.full_name
          data[`${field.name}_id`]=studentOption.id
          data[`${field.name}_identifier`]=studentOption.identifier
          data[`${field.name}_class_name`]=studentOption.class_name||''
        }else if(/kelas|class/.test(fieldKey)){
          data[field.name]=studentOption.class_name||''
        }else if(/alasan|keperluan|tujuan|perihal|keterangan|agenda|topik/.test(fieldKey)){
          data[field.name]=initialStudentPrefill.context
        }else if(/tanggal|hari/.test(fieldKey)){
          data[field.name]=new Date().toISOString().slice(0,10)
        }
      }
      setSelectedTemplate(template.id)
      setRequestData(data)
      setPersonFields(people)
      setToast('Data siswa dan konteks BK sudah diisi otomatis. Tinjau lalu simpan sebagai draft.')
      onStudentPrefillHandled?.()
    },0)
    return ()=>window.clearTimeout(timerId)
  },[error,initialStudentPrefill,loading,onStudentPrefillHandled,templates])

  const acceptSession=useCallback((nextSession:Session|null)=>{
    const nextUserId=nextSession?.user.id??null
    if(loadedUserIdRef.current!==nextUserId){
      loadedUserIdRef.current=nextUserId
      loadRequestRef.current={userId:nextUserId,generation:loadRequestRef.current.generation+1,promise:null}
      setRole(null);setRequests([]);setTemplates([]);setCategories([]);setSignatories([]);setIncoming([]);setOutgoing([]);setDispositions([]);setDispositionAssignees([]);setDispositionEdits({});setNotifications([]);setError('')
      setSelfSubject(null);setSelectedSubject(null);setRequestSubjectIdentity(null);setSubjectOptions([]);setSubjectSearch('');setSubjectError('')
      setProfileReady(false)
      setLoading(Boolean(nextUserId))
    }
    setSession(current=>current?.user.id===nextUserId?current:nextSession)
  },[])

  const loadAll=useCallback(async(silent=false,force=false):Promise<void>=>{
    const uid=session?.user.id
    if(!uid)return
    lastAutoRefreshAt.current=Date.now()
    const currentRequest=loadRequestRef.current
    if(!force&&currentRequest.userId===uid&&currentRequest.promise)return currentRequest.promise
    const generation=currentRequest.generation+1
    loadRequestRef.current={userId:uid,generation,promise:null}
    if(!silent){setLoading(true);setError('')}
    const request=(async()=>{
      const cleanupKey=`persuratan:cleanup-expired:${uid}`
      let cleanupAlreadyAttempted=cleanupAttemptedUserRef.current===uid
      try{
        cleanupAlreadyAttempted=cleanupAlreadyAttempted||sessionStorage.getItem(cleanupKey)==='1'
      }catch(storageError){
        console.warn('Status pembersihan pengajuan surat tidak dapat dibaca dari penyimpanan sesi:',storageError)
      }
      if(!cleanupAlreadyAttempted){
        cleanupAttemptedUserRef.current=uid
        try{sessionStorage.setItem(cleanupKey,'1')}catch(storageError){
          console.warn('Status pembersihan pengajuan surat tidak dapat disimpan di penyimpanan sesi:',storageError)
        }
        const {error:cleanupError}=await supabase.rpc('cleanup_expired_letter_requests')
        if(cleanupError)console.warn('Pembersihan pengajuan surat kadaluarsa tidak tersedia:',cleanupError.message)
      }
      const {data:roleData,error:roleErr}=await supabase.rpc('letter_current_role')
      const requestRole=!roleErr&&isLetterRole(roleData)?roleData:null
      const canLoadIncoming=Boolean(requestRole&&['administrator','operator','kepala_tu','staf_tu','kepala_sekolah'].includes(requestRole))
      const canLoadOutgoing=Boolean(requestRole&&['administrator','operator','kepala_tu','staf_tu'].includes(requestRole))
      const canLoadDispositions=Boolean(requestRole&&rolePageAccess[requestRole].includes('dispositions'))
      const canLoadDispositionAssignees=Boolean(requestRole&&['administrator','operator','kepala_tu','kepala_sekolah'].includes(requestRole))
      const canLoadSignatories=Boolean(requestRole)
      const selfSubjectQuery=requestRole==='pemohon'||requestRole==='guru_staf'
        ?supabase.rpc('letter_search_subject_profiles',{p_query:'',p_kind:'self'})
        :Promise.resolve({data:null,error:null})
      let requestsQuery=supabase.from('letter_requests')
        .select('*, letter_templates(name, category_id, requires_principal_approval, requires_number, available_to_teacher, hide_requester_identity, html_content, fields_schema, page_settings), letter_issued(id,letter_number,issue_date,signer_name,signer_position,signer_nip,html_snapshot,tte_html_snapshot), letter_approvals(approver_role,decision)')
        .order('created_at',{ascending:false})
      if(!requestRole||!GLOBAL_REQUEST_ROLES.has(requestRole))requestsQuery=requestsQuery.eq('requester_id',uid)
      const [{data:reqData,error:reqErr},{data:tplData,error:tplErr},{data:inData,error:inErr},{data:outData,error:outErr},{data:notifData,error:notifErr},{data:categoryData,error:categoryErr},{data:identityData,error:identityErr},{data:signatoryData,error:signatoryErr},{data:dispositionData,error:dispositionErr},{data:assigneeData,error:assigneeErr},{data:selfSubjectData,error:selfSubjectErr}] = await Promise.all([
        requestsQuery,
        supabase.from('letter_templates').select('*, letter_categories(name,code)').order('name'),
        canLoadIncoming ? supabase.from('letter_incoming').select('*').order('received_date',{ascending:false}) : Promise.resolve({data:null,error:null}),
        canLoadOutgoing ? supabase.from('letter_outgoing').select('*').order('letter_date',{ascending:false}) : Promise.resolve({data:null,error:null}),
        supabase.from('letter_notifications').select('*').order('created_at',{ascending:false}).limit(30),
        supabase.from('letter_categories').select('id,name,code').eq('is_active',true).order('name'),
        supabase.rpc('letter_requester_identity').maybeSingle(),
        canLoadSignatories ? supabase.rpc('letter_get_signatories') : Promise.resolve({data:null,error:null}),
        canLoadDispositions ? supabase.from('letter_dispositions').select('*').order('created_at',{ascending:false}) : Promise.resolve({data:null,error:null}),
        canLoadDispositionAssignees ? supabase.rpc('letter_disposition_assignees') : Promise.resolve({data:null,error:null}),
        selfSubjectQuery,
      ])
      if(loadRequestRef.current.generation!==generation)return
      const loadError=roleErr||reqErr||tplErr||inErr||outErr||notifErr||categoryErr||identityErr||signatoryErr||dispositionErr||assigneeErr
      setError(loadError?(isSupabaseRateLimitError(loadError)?`HTTP 429: ${loadError.message}`:loadError.message):'')
      if(!roleErr)setRole(isLetterRole(roleData)?roleData:null)
      if(!reqErr)setRequests(reqData||[])
      if(!tplErr)setTemplates((tplData||[]).map((t: LetterTemplate & {letter_categories?:LetterTemplate['category']})=>({
        ...t,
        category:t.letter_categories,
        fields_schema:Array.isArray(t.fields_schema)?t.fields_schema.map(normalizeTemplateField):[],
      })))
      if(!inErr)setIncoming(inData||[])
      if(!outErr)setOutgoing(outData||[])
      if(!dispositionErr)setDispositions(dispositionData||[])
      if(!assigneeErr)setDispositionAssignees(assigneeData||[])
      if(!notifErr)setNotifications(notifData||[])
      if(!categoryErr)setCategories(categoryData??[])
      if(!identityErr){
        const identity=isRequesterIdentity(identityData)?identityData:null
        setMyName(identity?.full_name||person?.full_name||currentUser?.username||'')
        setMyNip(identity?.nip||person?.nip_or_nisn||currentUser?.username||'')
        setMyPosition(identity?.position||person?.jabatan||person?.class_name||'')
        setProfileReady(true)
      }
      if(requestRole==='pemohon'||requestRole==='guru_staf'){
        const ownSubject=parseLetterSubjectProfiles(selfSubjectData)[0]??null
        setSelfSubject(selfSubjectErr?null:ownSubject)
        setSubjectError(selfSubjectErr?.message??(!ownSubject?'Data identitas mandiri tidak ditemukan.':''))
      }else{
        setSelfSubject(null)
        setSubjectError('')
      }
      if(!signatoryErr)setSignatories(signatoryData??[])
    })()
    loadRequestRef.current.promise=request
    try{
      await request
    }catch(loadError){
      if(!isSupabaseRateLimitError(loadError))console.error('Data Persuratan gagal dimuat:',loadError)
      if(loadRequestRef.current.generation===generation)setError(isSupabaseRateLimitError(loadError)?`HTTP 429: ${loadError instanceof Error?loadError.message:String(loadError)}`:loadError instanceof Error?loadError.message:String(loadError))
    }finally{
      if(loadRequestRef.current.generation===generation){
        loadRequestRef.current.promise=null
        setLoading(false)
      }
    }
  },[currentUser?.username,person?.full_name,person?.nip_or_nisn,person?.jabatan,person?.class_name,session?.user.id])

  useEffect(()=>{
    let active=true
    if(!canSearchLetterSubjects||subjectSearch.trim().length<2)return
    const timer=window.setTimeout(async()=>{
      setSubjectLoading(true)
      const {data,error:searchError}=await supabase.rpc('letter_search_subject_profiles',{
        p_query:subjectSearch.trim().slice(0,100),
        p_kind:'any',
      })
      if(!active)return
      setSubjectLoading(false)
      if(searchError){
        setSubjectOptions([])
        setSubjectError(searchError.message)
        return
      }
      setSubjectError('')
      setSubjectOptions(parseLetterSubjectProfiles(data))
    },250)
    return ()=>{
      active=false
      window.clearTimeout(timer)
    }
  },[canSearchLetterSubjects,subjectSearch])

  useEffect(()=>{
    let active=true
    getValidSupabaseSession().then((session)=>{
      if(!active)return
      acceptSession(session)
      setSessionReady(true)
    }).catch(sessionError=>{
      if(!active)return
      setError(sessionError instanceof Error?sessionError.message:String(sessionError))
      setSessionReady(true)
    })
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_e,s)=>{
      if(active)acceptSession(s)
    })
    return ()=>{active=false;subscription.unsubscribe()}
  },[acceptSession])
  const sessionUserId=session?.user.id??null
  useEffect(()=>{
    if(!sessionUserId)return
    const timerId=window.setTimeout(()=>void loadAll(Boolean(role)),0)
    return ()=>window.clearTimeout(timerId)
  },[sessionUserId,role,loadAll])
  useEffect(()=>{
    if(!sessionUserId)return
    const refreshVisibleData=()=>{
      if(document.visibilityState==='visible'&&Date.now()-lastAutoRefreshAt.current>=120_000){
        lastAutoRefreshAt.current=Date.now()
        void loadAll(true)
      }
    }
    const intervalId=window.setInterval(refreshVisibleData,5*60_000)
    document.addEventListener('visibilitychange',refreshVisibleData)
    return ()=>{
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange',refreshVisibleData)
    }
  },[sessionUserId,loadAll])
  useEffect(()=>{
    const intervalId=window.setInterval(()=>setExpiryClock(Date.now()),60_000)
    return ()=>window.clearInterval(intervalId)
  },[])
  useEffect(()=>{
    if(!sessionUserId)return
    const channel=supabase.channel(`letter-notifications-${sessionUserId}`)
      .on('postgres_changes',{
        event:'INSERT',
        schema:'public',
        table:'letter_notifications',
        filter:`user_id=eq.${sessionUserId}`,
      },payload=>{
        const row=payload.new as Partial<LetterNotification>
        if(typeof row.id!=='string'||typeof row.title!=='string'||typeof row.body!=='string'||typeof row.created_at!=='string'||typeof row.is_read!=='boolean')return
        const notification:LetterNotification={
          id:row.id,title:row.title,body:row.body,created_at:row.created_at,is_read:row.is_read,
          letter_request_id:typeof row.letter_request_id==='string'?row.letter_request_id:null,
        }
        setNotifications(previous=>[notification,...previous.filter(item=>item.id!==notification.id)].slice(0,30))
      })
      .subscribe()
    return ()=>{void supabase.removeChannel(channel)}
  },[sessionUserId])
  function notify(msg:string){setToast(msg)}
  async function markNotificationRead(notification:LetterNotification){
    if(notification.is_read)return
    const {error}=await supabase.from('letter_notifications').update({is_read:true}).eq('id',notification.id)
    if(error){notify(`Notifikasi gagal diperbarui: ${error.message}`);return}
    setNotifications(previous=>previous.map(item=>item.id===notification.id?{...item,is_read:true}:item))
  }
  async function auditLetter(action:string,details:string){
    try{
      await logAppActivity({actorId:currentUser?.id,actorLabel:currentUser?.full_name||currentUser?.username,action,moduleKey:'Persuratan',details})
    }catch(error){
      notify(`Perubahan tersimpan, tetapi audit aktivitas gagal: ${error instanceof Error?error.message:String(error)}`)
    }
  }
  async function createRequest(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(role==='pemohon'){notify('Akun siswa tidak dapat mengajukan surat.');return}
    if(!session){notify('Sesi login tidak tersedia. Masuk kembali untuk melanjutkan.');return}
    const template=activeTemplates.find(item=>item.id===selectedTemplate)
      ||(requestDraftId?templates.find(item=>item.id===selectedTemplate):undefined)
    if(!template){notify('Pilih format surat aktif dari database.');return}
    if(!profileReady||(!template.hide_requester_identity&&!myName.trim())){
      notify('Identitas akun belum tersedia. Muat ulang data sebelum mengajukan surat.')
      return
    }
    const editingRequest=requestDraftId?requests.find(request=>request.id===requestDraftId):undefined

    setBusy(true)
    const payload={
      template_id:template.id,
      requester_id:session.user.id,
      requester_name:myName.trim()||'Pengaju internal',
      requester_nip:myNip.trim()||null,
      requester_position:myPosition.trim()||null,
      subject:form.subject?.trim()||template.subject||template.name,
      form_data:{
        ...subjectFieldValues(formSubject,template.fields_schema),
        ...requestData,
        ...(requestSubjectIdentity
          ? {subject_person_id:requestSubjectIdentity.id,subject_person_kind:requestSubjectIdentity.kind,subject_person_name:requestSubjectIdentity.fullName}
          : role==='guru_staf'&&selfSubject
            ? {subject_person_id:selfSubject.id,subject_person_kind:selfSubject.kind,subject_person_name:selfSubject.full_name}
            : {}),
        request_tte_kepsek:requestTteKepsek,
      },
      status:editingRequest?.status==='revision'?'revision':'draft',
    }
    const result=requestDraftId
      ? await supabase.from('letter_requests').update(payload).eq('id',requestDraftId).eq('requester_id',session.user.id).select('id').single()
      : await supabase.from('letter_requests').insert(payload).select('id').single()
    if(result.error){
      notify(result.error.message)
      setBusy(false)
      return
    }
    const requestId=result.data.id
    if((e.nativeEvent as SubmitEvent).submitter instanceof HTMLButtonElement
      && (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='submit'){
      const {error:submitError}=await supabase.rpc('letter_submit_request',{p_request_id:requestId})
      if(submitError){
        notify(`Draft tersimpan, tetapi pengiriman gagal: ${submitError.message}`)
        await loadAll(true)
        setBusy(false)
        return
      }
      await auditLetter('Pengajuan surat dikirim',`${myName} · ${payload.subject}`)
      notify('Pengajuan berhasil dikirim ke Kepala TU')
    }else{
      await auditLetter('Draft pengajuan disimpan',`${myName} · ${payload.subject}`)
      notify('Draft pengajuan berhasil disimpan')
    }
    setRequestDraftId(null)
    setRequestTteKepsek(false)
    setSelectedSubject(null)
    setRequestSubjectIdentity(null)
    setPage('requests')
    await loadAll(true)
    setBusy(false)
  }
  async function submitRequest(id:string){
    if(role==='pemohon'){notify('Akun siswa tidak dapat mengajukan surat.');return}
    setBusy(true);const {error}=await supabase.rpc('letter_submit_request',{p_request_id:id})
    if(error)notify(error.message);else{await auditLetter('Pengajuan surat dikirim',`Pengajuan ${id} dikirim untuk diperiksa.`);notify('Pengajuan berhasil dikirim ke Kepala TU');await loadAll(true)}
    setBusy(false)
  }
  function review(request:LetterRequest){
    setReviewRequest(request)
    setSelectedTteSlots(Array.isArray(request.tte_kepsek_slots)?request.tte_kepsek_slots:[])
    setReviewDecision('revision')
    setReviewNote('')
    setPreviewRequest(request)
    setModal({type:'review'})
  }
  async function submitReview(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!reviewRequest)return
    if(reviewDecision!=='approved'&&!reviewNote.trim()){notify('Catatan wajib diisi untuk revisi atau penolakan.');return}
    setBusy(true)
    if(isPrincipalTteManager&&requestWantsPrincipalTte(reviewRequest)
      &&!await persistPrincipalTteSlots(reviewRequest,selectedTteSlots,false)){
      setBusy(false)
      return
    }
    const {error}=await supabase.rpc('letter_review_request',{
      p_request_id:reviewRequest.id,
      p_decision:reviewDecision,
      p_note:reviewNote.trim()||null,
    })
    if(error)notify(error.message)
    else{
      await auditLetter(`Pengajuan surat ${reviewDecision}`,`Pengajuan ${reviewRequest.request_code} · ${reviewNote||'Tanpa catatan'}`)
      notify('Keputusan berhasil disimpan')
      setModal(null)
      await loadAll(true)
    }
    setBusy(false)
  }
  async function bulkApproveSklTteRequests(){
    const selected=selectedSklTteRequests.filter(request=>['submitted','resubmitted','in_review'].includes(request.status))
    if(!['kepala_tu','administrator'].includes(role??'')||!selected.length){
      notify('Pilih antrean SKL yang menunggu persetujuan Kepala TU.')
      return
    }
    if(!window.confirm(`Setujui ${selected.length} pengajuan SKL terpilih untuk diteruskan ke TTE Kepala Sekolah?`))return
    setBusy(true)
    setError('')
    let completed=0
    const failures:string[]=[]
    try{
      for(const request of selected){
        const {error:reviewError}=await supabase.rpc('letter_review_request',{
          p_request_id:request.id,
          p_decision:'approved',
          p_note:null,
        })
        if(reviewError){
          failures.push(`${request.request_code}: ${reviewError.message}`)
          continue
        }
        completed+=1
        await auditLetter('Persetujuan massal SKL',`Pengajuan ${request.request_code} disetujui Kepala TU.`)
      }
      setSelectedSklTteRequestIds([])
      if(failures.length)setError(failures.join(' · '))
      notify(`${completed} pengajuan SKL disetujui${failures.length?`; ${failures.length} gagal`:''}.`)
      await loadAll(true)
    }finally{
      setBusy(false)
    }
  }
  async function bulkSignSklTteRequests(){
    const selected=selectedSklTteRequests.filter(request=>request.status==='approved')
    const signerName=String(schoolSettings?.principal_name||'').trim()
    if(role!=='kepala_sekolah'||!selected.length){
      notify('Pilih antrean SKL yang sudah disetujui Kepala TU.')
      return
    }
    if(!signerName){
      notify('Nama Kepala Sekolah belum tersedia pada Pengaturan Sekolah.')
      return
    }
    if(!window.confirm(`Tandatangani TTE untuk ${selected.length} SKL terpilih? Setiap SKL akan menerima dokumen TTE dan QR verifikasi masing-masing.`))return
    setBusy(true)
    setError('')
    let completed=0
    const failures:string[]=[]
    try{
      for(const request of selected){
        const document=getRequestTemplate(request)
        if(!document){
          failures.push(`${request.request_code}: pratinjau dokumen SKL tidak tersedia`)
          continue
        }
        const {error:signError}=await supabase.rpc('letter_sign_skl_tte',{
          p_request_id:request.id,
          p_signer_name:signerName,
          p_signer_nip:String(schoolSettings?.principal_nip||'').trim()||null,
          p_tte_html_snapshot:document.html,
        })
        if(signError){
          failures.push(`${request.request_code}: ${signError.message}`)
          continue
        }
        completed+=1
        await auditLetter('TTE massal SKL',`SKL ${request.request_code} ditandatangani Kepala Sekolah.`)
      }
      setSelectedSklTteRequestIds([])
      if(failures.length)setError(failures.join(' · '))
      notify(`${completed} SKL ditandatangani${failures.length?`; ${failures.length} gagal`:''}.`)
      await loadAll(true,true)
    }finally{
      setBusy(false)
    }
  }
  function openIssue(request:LetterRequest){
    const year=new Date().getFullYear()
    const defaultSigner=findPrincipal(signatories)
    const requestTemplate=templates.find(template=>template.id===request.template_id)
    const requiresNumber=requestTemplate?.requires_number??(request.letter_templates?.requires_number!==false)
    const categoryId=requestTemplate?.category_id??request.letter_templates?.category_id
    if(requiresNumber&&!categoryId){
      notify(`Kategori format "${requestTemplate?.name||request.letter_templates?.name||request.subject}" belum ditentukan. Edit format surat dan pilih kategori sebelum menerbitkan nomor.`)
      return
    }
    const ktuFields=(requestTemplate?.fields_schema||request.letter_templates?.fields_schema||[])
      .filter(field=>TU_COMPLETABLE_TOKEN_NAMES.has(field.name.toLocaleLowerCase('id-ID')))
    const ktuValues=Object.fromEntries(ktuFields.map(field=>[
      field.name,
      String(request.form_data?.[field.name]??''),
    ]))
    setIssueRequest(request)
    setSelectedTteSlots(Array.isArray(request.tte_kepsek_slots)?request.tte_kepsek_slots:[])
    setIssueForm({
      letter_number:`421.03/001/UPT.SMA.07/MRS/DISDIK/${year}`,
      issue_date:formatIssueDate(getLocalDateIso()),
      signer_name:defaultSigner?.full_name||schoolProfileTokenValue('nama_kepala_sekolah',schoolSettings),
      signer_position:defaultSigner?.employment_status||'Kepala Sekolah',
      signer_nip:defaultSigner?.nip||schoolProfileTokenValue('nip_kepala_sekolah',schoolSettings),
      ktu_fields:ktuValues,
    })
    setPreviewRequest(request)
    setModal({type:'issue'})
  }
  async function submitIssue(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!issueRequest)return
    const issueDate=parseIssueDate(issueForm.issue_date)
    if(!issueDate){
      notify('Tanggal terbit tidak valid. Gunakan format 26 November 2026 atau 26/11/2026.')
      return
    }
    const requestRequiresTte=requestWantsPrincipalTte(issueRequest)
    if(requestRequiresTte&&!previewDocument){
      notify('Pratinjau surat TTE tidak tersedia; nomor belum diterbitkan agar kode TTE tidak hilang.')
      return
    }
    setBusy(true)
    if(isPrincipalTteManager&&requestRequiresTte
      &&!await persistPrincipalTteSlots(issueRequest,selectedTteSlots,false)){
      setBusy(false)
      return
    }
    const issueParams={
      p_request_id:issueRequest.id,
      p_letter_number:issueForm.letter_number.trim(),
      p_issue_date:issueDate,
      p_signer_name:issueForm.signer_name.trim(),
      p_signer_position:issueForm.signer_position.trim(),
      p_signer_nip:issueForm.signer_nip.trim()||null,
      p_ktu_fields:issueForm.ktu_fields,
    }
    const result=requestRequiresTte
      ?await supabase.rpc('letter_issue_number_with_ktu_fields_and_tte',{
        ...issueParams,
        p_tte_html_snapshot:previewDocument?.html||'',
      })
      :await supabase.rpc('letter_issue_number_with_ktu_fields',issueParams)
    const {error}=result
    if(error)notify(error.message)
    else{
      await auditLetter('Nomor surat diterbitkan',`${issueRequest.request_code} · ${issueForm.letter_number}`)
      notify('Nomor surat berhasil diterbitkan dan masuk arsip')
      setModal(null)
      await loadAll(true,true)
    }
    setBusy(false)
  }
  async function persistPrincipalTteSlots(request:LetterRequest,slotIds:number[],showSuccess=true):Promise<boolean>{
    if(!isPrincipalTteManager||!requestWantsPrincipalTte(request)){
      notify('Pengajuan ini tidak meminta TTE Kepala Sekolah atau akses Anda tidak diizinkan.')
      return false
    }
    const slots=[...new Set(slotIds)].sort((first,second)=>first-second)
    if(slots.length>KEPSEK_TTE_CODES.length){
      notify(`Maksimal ${KEPSEK_TTE_CODES.length} slot dapat diberi kode TTE.`)
      return false
    }
    const {error}=await supabase.rpc('letter_update_tte_kepsek_slots',{
      p_request_id:request.id,
      p_slots:slots,
    })
    if(error){
      notify(`Pilihan kode TTE gagal disimpan: ${error.message}`)
      return false
    }
    setRequests(previous=>previous.map(item=>item.id===request.id?{...item,tte_kepsek_slots:slots}:item))
    setPreviewRequest(previous=>previous?.id===request.id?{...previous,tte_kepsek_slots:slots}:previous)
    setReviewRequest(previous=>previous?.id===request.id?{...previous,tte_kepsek_slots:slots}:previous)
    setIssueRequest(previous=>previous?.id===request.id?{...previous,tte_kepsek_slots:slots}:previous)
    setSelectedTteSlots(slots)
    if(showSuccess)notify('Pilihan kode TTE Kepala Sekolah berhasil disimpan.')
    return true
  }
  async function savePrincipalTteSlots(request:LetterRequest){
    setBusy(true)
    await persistPrincipalTteSlots(request,selectedTteSlots)
    setBusy(false)
  }
  function togglePrincipalTteSlot(request:LetterRequest,slotId:number,checked:boolean){
    const next=checked
      ?[...new Set([...selectedTteSlots,slotId])].sort((first,second)=>first-second)
      :selectedTteSlots.filter(id=>id!==slotId)
    if(next.length>KEPSEK_TTE_CODES.length){
      notify(`Maksimal ${KEPSEK_TTE_CODES.length} slot dapat diberi kode TTE.`)
      return
    }
    setSelectedTteSlots(next)
    setPreviewRequest(previous=>previous?.id===request.id?{...previous,tte_kepsek_slots:next}:previous)
  }
  function openNewTemplate(){
    setEditingTemplateId(null)
    setTemplateSourceFilePath('')
    setLogoPosition('top')
    setTemplateFields([])
    setTokenDraft('')
    setForm({
      name:'',
      description:'',
      category_id:'',
      subject:'',
      html_content:'<p>Nomor: {nomor_surat}<br>Lampiran: {lampiran}<br>Hal: {perihal}</p><p>Kepada Yth.<br>{tujuan}</p><p>Dengan hormat,</p><p>{isi_surat}</p>',
      paper_size:'A4',
      requires_principal_approval:'false',
      requires_number:'true',
      is_active:'true',
      available_to_teacher:'true',
      hide_requester_identity:'false',
      margin_top_mm:'18',
      margin_right_mm:'17',
      margin_bottom_mm:'18',
      margin_left_mm:'17',
    })
    setTemplateFields(detectTemplateFields('<p>{nomor_surat} {lampiran} {perihal} {tujuan} {isi_surat}</p>'))
    setModal({type:'template'})
  }
  function editTemplate(template:LetterTemplate){
    setEditingTemplateId(template.id)
    setTemplateSourceFilePath(template.source_file_path||'')
    setLogoPosition(template.page_settings?.logo_position||'top')
    setTemplateFields(template.fields_schema||[])
    setForm({
      name:template.name,
      description:template.description||'',
      category_id:template.category_id||categories.find(category=>category.code===template.category?.code)?.id||'',
      subject:template.subject||'',
      html_content:template.html_content||'',
      paper_size:normalizePaperSize(template.page_settings?.size),
      requires_principal_approval:String(Boolean(template.requires_principal_approval)),
      requires_number:String(template.requires_number!==false),
      is_active:String(template.is_active!==false),
      available_to_teacher:String(template.available_to_teacher!==false),
      hide_requester_identity:String(Boolean(template.hide_requester_identity)),
      margin_top_mm:String(normalizePageMargins(template.page_settings?.margins_mm).top),
      margin_right_mm:String(normalizePageMargins(template.page_settings?.margins_mm).right),
      margin_bottom_mm:String(normalizePageMargins(template.page_settings?.margins_mm).bottom),
      margin_left_mm:String(normalizePageMargins(template.page_settings?.margins_mm).left),
    })
    setModal({type:'template'})
  }
  function duplicateTemplate(template:LetterTemplate){
    editTemplate(template)
    setEditingTemplateId(null)
    setForm(previous=>({...previous,name:`${template.name} (Salinan)`,is_active:'true'}))
  }
  async function deactivateTemplate(template:LetterTemplate){
    const {error}=await supabase.from('letter_templates').update({is_active:false,updated_by:session?.user.id}).eq('id',template.id)
    if(error)notify(error.message)
    else{notify('Template dinonaktifkan');await loadAll(true)}
  }
  async function activateTemplate(template:LetterTemplate){
    const {error}=await supabase.from('letter_templates').update({is_active:true,updated_by:session?.user.id}).eq('id',template.id)
    if(error)notify(error.message)
    else{notify('Template diaktifkan kembali');await loadAll(true)}
  }
  async function createTemplate(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    setBusy(true)
    if(!session){notify('Sesi login tidak tersedia. Masuk kembali untuk melanjutkan.');setBusy(false);return}
    if(!canManageTemplates){notify('Hanya Administrator atau Operator yang dapat mengelola format surat.');setBusy(false);return}
    if(form.requires_number!=='false'&&!String(form.category_id||'')){
      notify('Pilih kategori surat untuk format yang memerlukan nomor.')
      setBusy(false)
      return
    }
    const html=String(form.html_content||'').trim()
    if(!html){notify('Isi format surat wajib diisi.');setBusy(false);return}
    const fields=detectTemplateFields(html,templateFields)
    const marginsMm=normalizePageMargins({
      top:Number(form.margin_top_mm),
      right:Number(form.margin_right_mm),
      bottom:Number(form.margin_bottom_mm),
      left:Number(form.margin_left_mm),
    })
    const payload={
      name:String(form.name||'').trim(),
      description:String(form.description||'').trim()||null,
      category_id:String(form.category_id||'')||null,
      subject:String(form.subject||'').trim()||String(form.name||'').trim(),
      html_content:sanitizeTemplateHtml(html),
      page_settings:{size:normalizePaperSize(form.paper_size),margin_mm:marginsMm.top,margins_mm:marginsMm,logo_position:logoPosition},
      fields_schema:fields,
      requires_principal_approval:form.requires_principal_approval==='true',
      requires_number:form.requires_number!=='false',
      is_active:form.is_active!=='false',
      available_to_teacher:form.available_to_teacher!=='false',
      hide_requester_identity:form.hide_requester_identity==='true',
      source_file_path:templateSourceFilePath||null,
      updated_by:session.user.id,
    }
    const result=editingTemplateId
      ? await supabase.from('letter_templates').update(payload).eq('id',editingTemplateId)
      : await supabase.from('letter_templates').insert({...payload,created_by:session.user.id})
    if(result.error)notify(result.error.message)
    else{
      notify(editingTemplateId?'Template diperbarui':'Template berhasil dibuat')
      setModal(null);setForm({});setEditingTemplateId(null);setTemplateFields([])
      await loadAll(true)
    }
    setBusy(false)
  }
  async function importTemplateFile(file:File|null){
    if(!file)return
    if(!session){notify('Sesi login tidak tersedia. Masuk kembali untuk melanjutkan.');return}
    if(!canManageTemplates){notify('Hanya Administrator atau Operator yang dapat mengunggah format surat.');return}
    const extension=file.name.split('.').pop()?.toLocaleLowerCase('en-US')
    if(extension!=='docx'&&extension!=='pdf'){notify('Pilih file .docx atau .pdf.');return}
    if(file.size>15*1024*1024){notify('Ukuran file maksimal 15 MB.');return}
    setBusy(true)
    try{
      let html=''
      let paperSize:PaperSize='A4'
      let marginsMm=normalizePageMargins()
      if(extension==='docx'){
        const archive=await JSZip.loadAsync(await file.arrayBuffer())
        const documentXml=await archive.file('word/document.xml')?.async('string')
        if(!documentXml)throw new Error('DOCX tidak memiliki word/document.xml.')
        const stylesXml=await archive.file('word/styles.xml')?.async('string')??null
        const converted=parseDocxTemplateXml(documentXml,stylesXml)
        html=converted.html
        paperSize=converted.paperSize
        marginsMm=converted.marginsMm
      }else{
        const [pdfjsLib,pdfWorker]=await Promise.all([
          import('pdfjs-dist'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        ])
        pdfjsLib.GlobalWorkerOptions.workerSrc=pdfWorker.default
        const document=await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise
        const paragraphs:string[]=[]
        let detectedSize:PaperSize|null=null
        for(let pageNumber=1;pageNumber<=document.numPages;pageNumber+=1){
          const page=await document.getPage(pageNumber)
          const viewport=page.getViewport({scale:1})
          const pageWidthMm=viewport.width*25.4/72
          const pageHeightMm=viewport.height*25.4/72
          if(!detectedSize){
            if(Math.abs(pageWidthMm-215)<3&&Math.abs(pageHeightMm-330)<4
              ||Math.abs(pageHeightMm-215)<3&&Math.abs(pageWidthMm-330)<4)detectedSize='F4'
            else detectedSize='A4'
            paperSize=detectedSize
          }
          const content=await page.getTextContent()
          const pageItems:string[]=[]
          for(const item of content.items){
            if(!('str' in item)||!item.str.trim())continue
            const [x, baselineY]=viewport.convertToViewportPoint(item.transform[4],item.transform[5])
            const fontSize=Math.max(1,Math.hypot(item.transform[2],item.transform[3]))
            const styleName=String(item.fontName||'')
            const pdfStyle=content.styles[item.fontName]
            const fontStyle=/italic|oblique/i.test(styleName)?'italic':'normal'
            const fontWeight=/bold|black|demi|heavy/i.test(styleName)?'bold':'normal'
            const fontFamily=(pdfStyle?.fontFamily||(/times|serif/i.test(styleName)?'serif':/courier|mono/i.test(styleName)?'monospace':'Arial,sans-serif'))
              .replace(/[;<>]/g,'')
            const rotation=Math.atan2(item.transform[1],item.transform[0])*180/Math.PI
            const left=Math.max(0,Math.min(100,x/viewport.width*100))
            const top=Math.max(0,Math.min(100,(baselineY-fontSize*.82)/viewport.height*100))
            const pageWidthPoints=(paperSize==='F4'?215:210)*72/25.4
            const scaleToPaper=pageWidthPoints/viewport.width
            const scaledFontSize=fontSize*scaleToPaper
            const scaledWidth=item.width*scaleToPaper
            pageItems.push(`<span style="position:absolute;left:${left}%;top:${top}%;display:inline-block;width:${scaledWidth}pt;font-size:${scaledFontSize}pt;font-family:${fontFamily};font-style:${fontStyle};font-weight:${fontWeight};line-height:1;white-space:pre;transform:rotate(${rotation}deg)">${escapeHtml(item.str)}</span>`)
          }
          const mappedPageWidthMm=paperSize==='F4'?215:210
          const mappedPageHeightMm=paperSize==='F4'?330:297
          const breakStyle=pageNumber>1?'margin:0 -17mm':'margin:-18mm -17mm 0'
          paragraphs.push(`<div${pageNumber>1?' data-page-break="before"':''} style="position:relative;width:${mappedPageWidthMm}mm;height:${mappedPageHeightMm}mm;${breakStyle}">${pageItems.join('')}</div>`)
        }
        paperSize=detectedSize||'A4'
        html=paragraphs.join('')
        if(!html.trim())throw new Error('PDF tidak memiliki teks yang dapat diekstrak. Gunakan PDF berbasis teks atau unggah file DOCX.')
      }
      if(!html.trim())throw new Error('Isi dokumen tidak dapat dibaca.')
      const fileName=file.name.replace(/[^a-zA-Z0-9._-]/g,'_')
      const filePath=`${session.user.id}/templates/${Date.now()}-${fileName}`
      const {error:uploadError}=await supabase.storage.from('letter-files').upload(filePath,file,{
        contentType:extension==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        upsert:false,
      })
      if(uploadError)throw uploadError
      setTemplateSourceFilePath(filePath)
      setForm(previous=>({
        ...previous,
        html_content:html,
        paper_size:paperSize,
        margin_top_mm:String(marginsMm.top),
        margin_right_mm:String(marginsMm.right),
        margin_bottom_mm:String(marginsMm.bottom),
        margin_left_mm:String(marginsMm.left),
      }))
      setTemplateFields(detectTemplateFields(html,templateFields))
      notify(`Dokumen ${extension.toUpperCase()} berhasil dibaca. Periksa pratinjau dan skema variabel.`)
    }catch(error){
      notify(`Dokumen gagal diimpor: ${error instanceof Error?error.message:String(error)}`)
    }finally{
      setBusy(false)
    }
  }
  async function createIncoming(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true)
    if(!session){notify('Sesi login tidak tersedia. Masuk kembali untuk melanjutkan.');setBusy(false);return}
    const {error}=await supabase.from('letter_incoming').insert({...form,created_by:session.user.id})
    if(error)notify(error.message);else{notify('Surat masuk berhasil dicatat');setModal(null);setForm({});await loadAll(true)}
    setBusy(false)
  }
  async function createDisposition(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!dispositionDraft.incoming_id||!dispositionDraft.assigned_to||!dispositionDraft.instruction.trim()){
      notify('Pilih surat masuk dan penerima, lalu isi instruksi disposisi.')
      return
    }
    setBusy(true)
    try{
      const {error}=await supabase.rpc('letter_create_disposition',{
        p_incoming_id:dispositionDraft.incoming_id,
        p_assigned_to:dispositionDraft.assigned_to,
        p_instruction:dispositionDraft.instruction.trim(),
        p_due_date:dispositionDraft.due_date||null,
      })
      if(error){
        notify(`Disposisi gagal dikirim: ${error.message}`)
        return
      }
      const incomingLetter=incoming.find(item=>item.id===dispositionDraft.incoming_id)
      setModal(null)
      setDispositionDraft({incoming_id:'',assigned_to:'',instruction:'',due_date:''})
      notify('Disposisi berhasil dikirim dan status surat masuk diperbarui.')
      await loadAll(true,true)
      if(incomingLetter)await auditLetter('Disposisi surat dikirim',`${incomingLetter.external_number} · ${incomingLetter.subject}`)
    }catch(error){
      notify(`Disposisi gagal dikirim: ${error instanceof Error?error.message:String(error)}`)
    }finally{
      setBusy(false)
    }
  }
  async function updateDisposition(disposition:LetterDisposition){
    const edit=dispositionEdits[disposition.id]??{
      status:disposition.status,
      follow_up_note:disposition.follow_up_note??'',
    }
    if(edit.status==='completed'&&!edit.follow_up_note.trim()){
      notify('Catatan tindak lanjut wajib diisi sebelum disposisi diselesaikan.')
      return
    }
    setBusy(true)
    try{
      const {error}=await supabase.rpc('letter_update_disposition',{
        p_disposition_id:disposition.id,
        p_status:edit.status,
        p_follow_up_note:edit.follow_up_note.trim()||null,
      })
      if(error){
        notify(`Tindak lanjut gagal disimpan: ${error.message}`)
        return
      }
      setDispositionEdits(previous=>{
        const next={...previous}
        delete next[disposition.id]
        return next
      })
      notify('Status dan tindak lanjut disposisi berhasil diperbarui.')
      await loadAll(true,true)
      await auditLetter('Tindak lanjut disposisi diperbarui',disposition.instruction)
    }catch(error){
      notify(`Tindak lanjut gagal disimpan: ${error instanceof Error?error.message:String(error)}`)
    }finally{
      setBusy(false)
    }
  }
  function printDisposition(disposition:LetterDisposition){
    if(printing)return
    const linkedLetter=incoming.find(item=>item.id===disposition.incoming_id)
    if(!linkedLetter){
      notify('Detail surat masuk tidak tersedia untuk mencetak lembar disposisi.')
      return
    }
    const assignedName=dispositionAssignees.find(item=>item.user_id===disposition.assigned_to)?.full_name
      ||(disposition.assigned_to===session?.user.id?person?.full_name:null)
      ||'Staf Tata Usaha'
    const html=`<article class="letter-template-body disposition-print-sheet">
      <h1>LEMBAR DISPOSISI</h1>
      <table class="disposition-print-table">
        <tbody>
          <tr><th>Asal surat</th><td>${escapeHtml(linkedLetter.sender)}</td><th>Sifat surat</th><td>${escapeHtml(linkedLetter.letter_nature||'Biasa')}</td></tr>
          <tr><th>Nomor surat</th><td>${escapeHtml(linkedLetter.external_number)}</td><th>Tanggal surat</th><td>${escapeHtml(formatIssueDate(linkedLetter.letter_date)||'—')}</td></tr>
          <tr><th>Perihal</th><td colspan="3">${escapeHtml(linkedLetter.subject)}</td></tr>
          <tr><th>Tanggal diterima</th><td colspan="3">${escapeHtml(formatIssueDate(linkedLetter.received_date)||'—')}</td></tr>
        </tbody>
      </table>
      <section class="disposition-print-section">
        <h2>Diteruskan kepada</h2>
        <p>${escapeHtml(assignedName)}</p>
        ${disposition.due_date?`<small>Batas tindak lanjut: ${escapeHtml(formatIssueDate(disposition.due_date))}</small>`:''}
      </section>
      <section class="disposition-print-section">
        <h2>Isi disposisi</h2>
        <p class="disposition-print-instruction">${escapeHtml(disposition.instruction)}</p>
      </section>
      <section class="disposition-print-section">
        <h2>Catatan / tindak lanjut</h2>
        <p class="disposition-print-note">${escapeHtml(disposition.follow_up_note||'')}</p>
        <small>Status: ${escapeHtml(dispositionStatusLabels[disposition.status])} · Tanggal disposisi: ${escapeHtml(new Date(disposition.created_at).toLocaleDateString('id-ID'))}</small>
      </section>
      <div class="disposition-print-signatures">
        <div><strong>Kepala Sekolah</strong><span>Paraf</span><i></i></div>
        <div><strong>Kepala Tata Usaha</strong><span>Paraf</span><i></i></div>
        <div><strong>Penerima disposisi</strong><span>${escapeHtml(assignedName)}</span><i></i></div>
      </div>
    </article>`
    setPrinting(true)
    setPrintTarget({
      html,
      header:makeLetterheadHtml(schoolSettings,letterheadSlot,'top'),
      paperSize:'A4',
      marginsMm:normalizePageMargins({top:14,right:15,bottom:15,left:15}),
      isDraft:false,
      title:'Lembar Disposisi',
    })
  }
  async function downloadOutgoingAttachment(path:string){
    const {data,error}=await supabase.storage.from('letter-files').createSignedUrl(path,60)
    if(error){notify(`Lampiran surat keluar gagal dibuka: ${error.message}`);return}
    window.open(data.signedUrl,'_blank','noopener,noreferrer')
  }
  async function markRequestDownloaded(request:LetterRequest):Promise<boolean>{
    if(!session||request.requester_id!==session.user.id||!isRequestExpiryEligible(request)||request.downloaded_at)return true
    const {data,error}=await supabase.rpc('letter_mark_request_downloaded',{p_request_id:request.id})
    if(error){notify(`Status unduhan gagal dicatat: ${error.message}`);return false}
    const downloadedAt=typeof data==='string'?data:new Date().toISOString()
    setRequests(previous=>previous.map(item=>item.id===request.id?{...item,downloaded_at:downloadedAt}:item))
    setPreviewRequest(previous=>previous?.id===request.id?{...previous,downloaded_at:downloadedAt}:previous)
    return true
  }
  const getRequestTemplate=(request:LetterRequest,applyPrincipalTte=true):LetterDocumentMarkup|null=>{
    const activeTemplate=templates.find(template=>template.id===request.template_id)
    const issued=Array.isArray(request.letter_issued)?request.letter_issued[0]:request.letter_issued
    const savedTteSnapshot=requestWantsPrincipalTte(request)?issued?.tte_html_snapshot:''
    const isGraduationSkl=request.form_data?.template_source==='graduation_skl'
    const graduationSklHtml=typeof request.form_data?.skl_html==='string'?request.form_data.skl_html:''
    const html=savedTteSnapshot
      ||(isGraduationSkl&&graduationSklHtml?graduationSklHtml:'')
      ||activeTemplate?.html_content||request.letter_templates?.html_content||issued?.html_snapshot||''
    const fields=activeTemplate?.fields_schema||request.letter_templates?.fields_schema||[]
    if(!html)return null
    const values=requestDocumentValues(request,schoolSettings,signatories)
    const sklLetterheadSlot=request.form_data?.skl_letterhead_slot
    const requestLetterheadSlot=isGraduationSkl&&['1','2','3'].includes(String(sklLetterheadSlot))
      ?String(sklLetterheadSlot) as LetterheadSlot
      :letterheadSlot
    const hasValidTteAnchors=Boolean(savedTteSnapshot&&hasPrincipalTteAnchors(savedTteSnapshot))
    const renderedHtml=savedTteSnapshot
      ?hasValidTteAnchors?savedTteSnapshot:stripPrincipalTteMarkup(savedTteSnapshot)
      :renderTemplateContent(
        html,
        values,
        fields,
        Boolean(activeTemplate?.hide_requester_identity||request.letter_templates?.hide_requester_identity),
      )
    const principalName=String(values.nama_kepala_sekolah||'').trim()
    const isGraduationTte=isGraduationSkl&&requestWantsPrincipalTte(request)
    const tteSlots=Array.isArray(request.tte_kepsek_slots)&&request.tte_kepsek_slots.length
      ?request.tte_kepsek_slots
      :isGraduationTte?[1]:[]
    return {
      html:applyPrincipalTte&&requestWantsPrincipalTte(request)&&!hasValidTteAnchors
        ?renderPrincipalTteCodes(renderedHtml,principalName,tteSlots)
        :renderedHtml,
      header:makeLetterheadHtml(
        schoolSettings,
        requestLetterheadSlot,
        isGraduationSkl?'top':activeTemplate?.page_settings?.logo_position||request.letter_templates?.page_settings?.logo_position||'top',
      ),
      paperSize:isGraduationSkl
        ?((request.form_data?.skl_paper_size==='A4'||request.form_data?.skl_paper_size==='F4')?request.form_data.skl_paper_size:'F4')
        :normalizePaperSize(activeTemplate?.page_settings?.size||request.letter_templates?.page_settings?.size),
      marginsMm:normalizePageMargins(activeTemplate?.page_settings?.margins_mm||request.letter_templates?.page_settings?.margins_mm),
      isDraft:!isRequestExpiryEligible(request),
      title:request.subject,
    }
  }
  const openPreview=(request:LetterRequest)=>{setPreviewRequest(request);setModal({type:'preview'})}
  const printLetter=(request:LetterRequest)=>{
    if(printing)return
    const documentMarkup=getRequestTemplate(request)
    if(!documentMarkup){notify('Konten template surat tidak tersedia untuk pratinjau.');return}
    setPrinting(true)
    setPrintTarget(documentMarkup)
    void markRequestDownloaded(request).then(downloadTracked=>{
      if(!downloadTracked)notify('Surat akan dicetak, tetapi status unduhan gagal dicatat.')
    })
  }
  useEffect(()=>{
    if(!printTarget)return
    let cancelled=false
    let finished=false
    let cleanupTimer=0
    const cleanup=()=>{
      if(finished)return
      finished=true
      if(cleanupTimer)window.clearTimeout(cleanupTimer)
      window.removeEventListener('afterprint',cleanup)
      setPrintTarget(null)
      setPrinting(false)
    }
    const prepareAndPrint=async()=>{
      try{
        const portal=printPortalRef.current
        const content=portal?.querySelector<HTMLElement>('.letter-print-content')
        if(!portal||!content)throw new Error('Area dokumen cetak tidak tersedia.')
        await waitForPrintImages(portal)
        await document.fonts.ready
        if(!content.textContent?.trim())throw new Error('Isi surat untuk dicetak kosong.')
        await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
        await new Promise<void>(resolve=>window.setTimeout(resolve,150))
        if(cancelled)return
        positionPrincipalTteCodes(content)
        window.addEventListener('afterprint',cleanup,{once:true})
        cleanupTimer=window.setTimeout(cleanup,60000)
        window.print()
      }catch(printError){
        if(cancelled)return
        cleanup()
        setToast(`Gagal menyiapkan cetak: ${printError instanceof Error?printError.message:'Terjadi kesalahan yang tidak diketahui.'}`)
      }
    }
    void prepareAndPrint()
    return ()=>{
      cancelled=true
      if(cleanupTimer)window.clearTimeout(cleanupTimer)
      window.removeEventListener('afterprint',cleanup)
    }
  },[printTarget])
  const handlePrintLetter=()=>{
    if(previewRequest)printLetter(previewRequest)
  }
  const saveLetterPdf=(request:LetterRequest)=>{
    if(printing)return
    notify('Pada dialog cetak, pilih "Simpan sebagai PDF" untuk membuat PDF berbasis teks.')
    printLetter(request)
  }
  function editRequest(request:LetterRequest){
    if(role==='pemohon'||!['draft','revision'].includes(request.status)||request.requester_id!==session?.user.id)return
    const template=templates.find(item=>item.id===request.template_id)
    if(!template){notify('Format surat untuk pengajuan ini tidak lagi tersedia.');return}
    setRequestDraftId(request.id)
    setRequestTteKepsek(requestWantsPrincipalTte(request))
    const savedSubject=subjectProfileFromRequest(request)
    setRequestSubjectIdentity(savedSubject?{id:savedSubject.id,kind:savedSubject.kind,fullName:savedSubject.full_name}:null)
    setSelectedSubject(savedSubject)
    setSelectedTemplate(template.id)
    setForm({subject:request.subject})
    const savedFormData={...request.form_data} as Record<string,string>
    delete savedFormData.request_tte_kepsek
    setRequestData({
      ...savedFormData,
      nama:savedSubject?(savedFormData.nama??''):myName,
      NIP:savedSubject?(savedFormData.NIP??savedFormData.nip??''):myNip,
      jabatan:savedSubject?(savedFormData.jabatan??''):myPosition,
      nama_kepala_sekolah:typeof request.form_data?.nama_kepala_sekolah==='string'&&request.form_data.nama_kepala_sekolah.trim()
        ?request.form_data.nama_kepala_sekolah:schoolOfficerTokenValue('nama_kepala_sekolah',schoolSettings,signatories),
      nip_kepala_sekolah:typeof request.form_data?.nip_kepala_sekolah==='string'&&request.form_data.nip_kepala_sekolah.trim()
        ?request.form_data.nip_kepala_sekolah:schoolOfficerTokenValue('nip_kepala_sekolah',schoolSettings,signatories),
      nama_bendahara:schoolOfficerTokenValue('nama_bendahara',schoolSettings,signatories)||String(request.form_data?.nama_bendahara||''),
      nip_bendahara:schoolOfficerTokenValue('nip_bendahara',schoolSettings,signatories)||String(request.form_data?.nip_bendahara||''),
    })
    setPersonFields({})
    setPage('create')
  }
  const visibleRequests=useMemo(()=>requests.filter((r)=>{
    const q=search.toLowerCase()
    return !q||[r.request_code,r.subject,r.requester_name,r.status].some(v=>String(v||'').toLowerCase().includes(q))
  }),[requests,search])
  const approvalRequests=useMemo(()=>visibleRequests.filter(request=>{
    if(!['submitted','resubmitted','in_review','approved'].includes(request.status)||isFinalNoNumberApproval(request))return false
    if(role!=='kepala_sekolah'||request.status!=='approved')return true
    return Boolean(request.letter_templates?.requires_principal_approval)
      &&!request.letter_approvals?.some(approval=>approval.approver_role==='kepala_sekolah'&&approval.decision==='approved')
  }),[role,visibleRequests])
  const sklTteApprovalRequests=visibleRequests.filter(request=>{
    if(!isGraduationSklTteRequest(request))return false
    if(role==='kepala_sekolah'){
      return request.status==='approved'
        &&Boolean(request.letter_approvals?.some(approval=>
          ['kepala_tu','staf_tu','administrator'].includes(approval.approver_role)
          &&approval.decision==='approved'))
    }
    return ['kepala_tu','administrator'].includes(role??'')
      &&['submitted','resubmitted','in_review'].includes(request.status)
  })
  const displayedApprovalRequests=approvalQueueFilter==='skl_tte'?sklTteApprovalRequests:approvalRequests
  const selectedSklTteRequests=sklTteApprovalRequests.filter(request=>selectedSklTteRequestIds.includes(request.id))
  const allDisplayedSklTteSelected=displayedApprovalRequests.length>0
    &&displayedApprovalRequests.every(request=>selectedSklTteRequestIds.includes(request.id))
  const ownRequests=useMemo(()=>requests.filter(request=>request.requester_id===sessionUserId),[requests,sessionUserId])
  const ownVisibleRequests=useMemo(()=>visibleRequests.filter(request=>request.requester_id===sessionUserId),[sessionUserId,visibleRequests])
  const selectedTemplateRecord=templates.find(template=>template.id===selectedTemplate)
  const formSubject=selectedSubject??(role==='guru_staf'?selfSubject:null)
  const formSubjectValues=subjectTokenValues(formSubject)
  const issueTemplate=issueRequest?templates.find(template=>template.id===issueRequest.template_id):undefined
  const issueEditableFields=(issueTemplate?.fields_schema||issueRequest?.letter_templates?.fields_schema||[])
    .filter(field=>TU_COMPLETABLE_TOKEN_NAMES.has(field.name.toLocaleLowerCase('id-ID')))
  const liveFormValues={
    ...formSubjectValues,
    ...requestData,
    ...formSubjectValues,
    nama:requestData.nama??formSubjectValues.nama??myName,
    NIP:requestData.NIP??requestData.nip??formSubjectValues.nip??myNip,
    nip:requestData.nip??requestData.NIP??formSubjectValues.nip??myNip,
    jabatan:requestData.jabatan??formSubjectValues.jabatan??myPosition,
    nama_sekolah:schoolProfileTokenValue('nama_sekolah',schoolSettings),
    npsn:schoolProfileTokenValue('npsn',schoolSettings),
    alamat_sekolah:schoolProfileTokenValue('alamat_sekolah',schoolSettings),
    nama_kepala_sekolah:schoolOfficerTokenValue('nama_kepala_sekolah',schoolSettings,signatories)||requestData.nama_kepala_sekolah||'',
    nip_kepala_sekolah:schoolOfficerTokenValue('nip_kepala_sekolah',schoolSettings,signatories)||requestData.nip_kepala_sekolah||'',
    nama_bendahara:schoolOfficerTokenValue('nama_bendahara',schoolSettings,signatories)||requestData.nama_bendahara||'',
    nip_bendahara:schoolOfficerTokenValue('nip_bendahara',schoolSettings,signatories)||requestData.nip_bendahara||'',
  }
  const livePreviewHtml=selectedTemplateRecord
    ?renderTemplateContent(
      selectedTemplateRecord.html_content||'',
      liveFormValues,
      selectedTemplateRecord.fields_schema,
      Boolean(selectedTemplateRecord.hide_requester_identity),
    )
    :''
  const issuePreviewBase=issueRequest&&previewRequest?.id===issueRequest.id?previewRequest:issueRequest
  const issuePreviewRequest=modal?.type==='issue'&&issuePreviewBase
    ?{
      ...issuePreviewBase,
      form_data:{...issuePreviewBase.form_data,...issueForm.ktu_fields},
      letter_issued:{
        letter_number:issueForm.letter_number,
        issue_date:issueForm.issue_date,
        signer_name:issueForm.signer_name,
        signer_position:issueForm.signer_position,
        signer_nip:issueForm.signer_nip||null,
      },
    }
    :null
  const documentPreviewRequest=modal?.type==='issue'?issuePreviewRequest:previewRequest
  const previewDocument=documentPreviewRequest?getRequestTemplate(documentPreviewRequest):null
  const principalTtePreviewMarkup=previewRequest&&requestWantsPrincipalTte(previewRequest)
    ?getRequestTemplate(previewRequest,false):null
  const principalTteName=previewRequest
    ?String(requestDocumentValues(previewRequest,schoolSettings,signatories).nama_kepala_sekolah||'')
    :''
  const principalTteSlots=principalTtePreviewMarkup
    ?findPrincipalSignatureSlots(principalTtePreviewMarkup.html,principalTteName)
    :[]
  function insertTemplateToken(name:string){
    const editor=templateHtmlRef.current
    const current=String(form.html_content||'')
    const start=editor?.selectionStart??current.length
    const end=editor?.selectionEnd??start
    const replacement=`{${name}}`
    const next=`${current.slice(0,start)}${replacement}${current.slice(end)}`
    setForm(previous=>({...previous,html_content:next}))
    setTemplateFields(detectTemplateFields(next,templateFields))
    window.requestAnimationFrame(()=>{
      editor?.focus()
      editor?.setSelectionRange(start+replacement.length,start+replacement.length)
    })
  }
  function updateTemplateField(index:number,changes:Partial<TemplateField>){
    setTemplateFields(previous=>previous.map((field,fieldIndex)=>fieldIndex===index?{...field,...changes}:field))
  }
  function chooseSubject(subject:LetterSubjectProfile|null){
    setSelectedSubject(subject)
    setRequestSubjectIdentity(subject?{id:subject.id,kind:subject.kind,fullName:subject.full_name}:null)
    setSubjectSearch('')
    setSubjectOptions([])
    setPersonFields({})
    const fields=selectedTemplateRecord?.fields_schema??[]
    if(subject){
      setRequestData(previous=>({...previous,...subjectFieldValues(subject,fields)}))
      return
    }
    setRequestData(previous=>{
      const next={...previous}
      fields.filter(field=>SUBJECT_TOKEN_NAMES.has(field.name.toLocaleLowerCase('id-ID'))).forEach(field=>delete next[field.name])
      fields.filter(field=>USER_TOKEN_NAMES.has(field.name.toLocaleLowerCase('id-ID'))).forEach(field=>{
        const normalized=field.name.toLocaleLowerCase('id-ID')
        next[field.name]=normalized==='nama'?myName:normalized==='nip'?myNip:myPosition
      })
      return next
    })
  }
  const renderTemplateField=(field:TemplateField)=>{
    const normalized=field.name.toLocaleLowerCase('id-ID')
    if(BURSAR_TOKEN_NAMES.has(normalized)){
      const bursar=findBursar(signatories)
      const officerValue=schoolOfficerTokenValue(normalized,schoolSettings,signatories)
      const value=officerValue||requestData[field.name]||''
      const helperText=officerValue
        ?'Diambil otomatis dari jabatan Bendahara pada Data Induk.'
        :bursar?'Data pegawai Bendahara ditemukan, tetapi nilai ini belum diisi di Data Induk. Lengkapi manual atau perbarui Data Induk.'
          :'Bendahara belum terdaftar di Data Induk. Masukkan nilainya di sini atau lengkapi Data Induk.'
      return <label className="request-field-automatic" key={field.name}>{field.label}<input required={!!field.required&&!officerValue} value={value} readOnly={!!officerValue} aria-readonly={!!officerValue} onChange={event=>setRequestData(previous=>({...previous,[field.name]:event.target.value}))} placeholder="Lengkapi nama dan NIP Bendahara"/><small>{helperText}</small></label>
    }
    if(field.type==='auto_school'||SCHOOL_PROFILE_TOKEN_NAMES.has(normalized)){
      const profileValue=normalized==='nama_kepala_sekolah'||normalized==='nip_kepala_sekolah'
        ?schoolOfficerTokenValue(normalized,schoolSettings,signatories)
        :schoolProfileTokenValue(normalized,schoolSettings)
      const value=profileValue||requestData[field.name]||''
      return <label className="request-field-automatic" key={field.name}>{field.label}<input value={value} readOnly aria-readonly="true" placeholder="Lengkapi di Data Induk → Sekolah & Sinkron"/><small>Diambil otomatis dari Data Induk sekolah.</small></label>
    }
    if(formSubject&&['nama','nip','jabatan'].includes(normalized)){
      return <label className="request-field-automatic" key={field.name}>{field.label}<input value={formSubjectValues[normalized]??''} readOnly aria-readonly="true" placeholder="Tidak tersedia pada Data Induk"/><small>Identitas subjek diambil otomatis dari Data Induk.</small></label>
    }
    if(field.type==='auto_user'||USER_TOKEN_NAMES.has(normalized)){
      const identityValue=normalized==='nama'?myName:normalized==='nip'?myNip:myPosition
      return <label key={field.name}>{field.label}<input value={requestData[field.name]??formSubjectValues[normalized]??identityValue} readOnly aria-readonly="true" placeholder="Identitas akun dimuat otomatis"/></label>
    }
    if(SUBJECT_TOKEN_NAMES.has(normalized)&&formSubject){
      const value=requestData[field.name]??formSubjectValues[normalized]??''
      return <label className="request-field-automatic" key={field.name}>{field.label}<input value={value} readOnly aria-readonly="true" placeholder="Tidak tersedia pada Data Induk"/><small>Data subjek diisi dari Data Induk dan hanya memuat nilai yang tersedia.</small></label>
    }
    if(TU_COMPLETABLE_TOKEN_NAMES.has(normalized)){
      const value=requestData[field.name]||''
      return <label className="request-field-optional" key={field.name}>{field.label}<input type={field.type==='date'?'date':'text'} value={value} onChange={event=>setRequestData(previous=>({...previous,[field.name]:event.target.value}))}/><small>Boleh dikosongkan jika belum tahu; akan dilengkapi Kepala Tata Usaha.</small></label>
    }
    if(field.type==='kepala_tu_only'||OFFICE_TOKEN_NAMES.has(normalized)){
      return <div className="letter-office-field" key={field.name}><strong>{field.label}</strong><small>{normalized==='nomor_surat'?'Akan diisi dan diterbitkan oleh Kepala Tata Usaha.':'Akan dilengkapi Kepala Tata Usaha saat menerbitkan surat.'}</small></div>
    }
    const type=personFieldType(field)
    if(!type){
      const value=requestData[field.name]||''
      const onChange=(nextValue:string)=>setRequestData(previous=>({...previous,[field.name]:nextValue}))
      if(field.type==='textarea')return <label className="span-2" key={field.name}>{field.label}{field.required?' *':''}<textarea required={!!field.required} rows={3} value={value} onChange={event=>onChange(event.target.value)}/></label>
      return <label key={field.name}>{field.label}{field.required?' *':''}<input type={field.type==='date'||field.type==='time'?field.type:'text'} required={!!field.required} value={value} onChange={event=>onChange(event.target.value)}/></label>
    }
    return <label key={field.name}>{field.label}{field.required?' *':''}<PersonPicker
      value={personFields[field.name]??null}
      personType={type}
      required={!!field.required}
      onChange={(person)=>{
        setPersonFields((previous)=>{
          const next={...previous}
          if(person)next[field.name]=person
          else delete next[field.name]
          return next
        })
        setRequestData((previous)=>({
          ...previous,
          [field.name]:person?.full_name||'',
          [`${field.name}_id`]:person?.id||'',
          [`${field.name}_identifier`]:person?.identifier||'',
          [`${field.name}_class_name`]:person?.class_name||'',
        }))
      }}
    /></label>
  }
  const stats=[
    ['Total Pengajuan',(isAdmin?requests:ownRequests).length,Files],['Surat Diproses',(isAdmin?requests:ownRequests).filter(r=>isLetterInProgress(r.status)&&!isFinalNoNumberApproval(r)).length,ClipboardCheck],
    ['Diterbitkan',(isAdmin?requests:ownRequests).filter(r=>r.status==='issued'||isFinalNoNumberApproval(r)).length,Send],['Perlu Revisi',(isAdmin?requests:ownRequests).filter(r=>r.status==='revision').length,RefreshCw]
  ] as const
  const dashboardRequests=isAdmin?requests:ownRequests
  const pendingDownloadCount=dashboardRequests.filter(request=>isRequestExpiryEligible(request)&&!request.downloaded_at).length
  const roleScopedRequests=role==='pemohon'||role==='guru_staf'?ownVisibleRequests:visibleRequests
  const filteredDispositions=dispositions.filter(disposition=>{
    const linkedLetter=incoming.find(item=>item.id===disposition.incoming_id)
    const assignee=disposition.assigned_to===session?.user.id
      ?'anda'
      :dispositionAssignees.find(item=>item.user_id===disposition.assigned_to)?.full_name||'staf tata usaha'
    return !search||`${linkedLetter?.external_number||''} ${linkedLetter?.sender||''} ${linkedLetter?.subject||''} ${disposition.instruction} ${disposition.follow_up_note||''} ${assignee}`.toLocaleLowerCase('id-ID').includes(search.toLocaleLowerCase('id-ID'))
  })
  const agendaRows=[
    ...incoming.map(letter=>({
      id:`incoming:${letter.id}`,date:letter.received_date,kind:'Surat Masuk',category:letter.letter_nature||'Surat Masuk',
      number:letter.external_number,subject:letter.subject,party:letter.sender,status:letter.follow_up_status,
    })),
    ...outgoing.map(letter=>({
      id:`outgoing:${letter.id}`,date:letter.letter_date,kind:'Surat Keluar',category:'Surat Keluar',
      number:letter.external_number||'',subject:letter.subject,party:letter.recipient,status:letter.delivery_status,
    })),
    ...roleScopedRequests.filter(request=>request.status==='issued'||isFinalNoNumberApproval(request)).map(request=>{
      const issued=Array.isArray(request.letter_issued)?request.letter_issued[0]:request.letter_issued
      const sklTte=isGraduationSklTteRequest(request)
      return {
        id:`request:${request.id}`,
        date:issued?.issue_date||request.issued_at||request.approved_at||request.created_at,
        kind:'Surat Keluar',
        category:sklTte?'SKL Ber-TTE':request.letter_templates?.name||'Surat Keluar',
        number:issued?.letter_number||'',
        subject:request.subject,
        party:request.requester_name,
        status:sklTte?'TTE Kepala Sekolah':'Diterbitkan',
      }
    }),
  ].sort((first,second)=>second.date.localeCompare(first.date))
  const agendaYears=[...new Set([String(new Date().getFullYear()),...agendaRows.map(row=>row.date.slice(0,4))])].sort().reverse()
  const agendaCategories=[...new Set(agendaRows.map(row=>row.category))].sort((first,second)=>first.localeCompare(second,'id'))
  const filteredAgendaRows=agendaRows.filter(row=>
    (agendaMonth==='all'||Number(row.date.slice(5,7))===Number(agendaMonth))
    &&(agendaYear==='all'||row.date.slice(0,4)===agendaYear)
    &&(agendaCategory==='all'||row.category===agendaCategory)
    &&(!search||`${row.number} ${row.subject} ${row.party} ${row.category}`.toLocaleLowerCase('id-ID').includes(search.toLocaleLowerCase('id-ID'))),
  )
  function exportAgendaCsv(){
    const quote=(value:string)=>`"${value.replaceAll('"','""')}"`
    const contents=['Tanggal,Jenis,Kategori,Nomor,Perihal,Pihak,Status',...filteredAgendaRows.map(row=>
      [row.date,row.kind,row.category,row.number,row.subject,row.party,row.status].map(value=>quote(String(value||''))).join(','),
    )].join('\r\n')
    const url=URL.createObjectURL(new Blob([`\uFEFF${contents}`],{type:'text/csv;charset=utf-8'}))
    const anchor=document.createElement('a')
    anchor.href=url
    anchor.download=`buku-agenda-persuratan-${agendaYear}-${agendaMonth}.csv`
    anchor.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  if(!session) return <div className="letter-app"><div className="sso-state"><div className="sso-card"><div className="brand-mark">7</div><span className="eyebrow">SUPER APP · SMAN 7 MAROS</span><h1>{sessionReady?'Sesi masuk tidak ditemukan':'Memverifikasi sesi masuk'}</h1><p>{sessionReady?error||'Persuratan menggunakan sesi login dari Super App. Kembali ke halaman utama untuk masuk.':'Memeriksa sesi Super App…'}</p>{sessionReady&&onBack&&<button className="primary" onClick={onBack}><ChevronLeft size={17}/> Kembali ke Super App</button>}</div></div></div>
  return <><div className={`letter-app${page==='agenda'?' is-printing-agenda':''}`}><div className="app-shell">
    <header className="portal-header">
      <button className="brand brand-button" onClick={()=>setPage('dashboard')} aria-label="Buka dashboard Persuratan"><div className="brand-mark small">{schoolSettings?.logo_url&&/^https?:\/\//i.test(schoolSettings.logo_url)?<img src={schoolSettings.logo_url} alt="" width="39" height="39"/>:'7'}</div><div><b>{schoolSettings?.school_name||'SMAN 7 MAROS'}</b><small>Persuratan Digital</small></div></button>
      <div className="portal-actions">{onBack&&<button className="back-portal" onClick={onBack}><ChevronLeft size={17}/> Super App</button>}<button className="icon-btn notification" onClick={()=>setModal({type:'notifications'})} aria-label="Notifikasi"><Bell size={19}/>{notifications.some(n=>!n.is_read)&&<i/>}</button><div className="top-user"><div className="avatar">{(person?.username||session.user.email||'U')[0].toUpperCase()}</div><span><b>{person?.username||session.user.email}</b><small>{role?roleLabels[role]:person?.role||'Pengguna'}</small></span></div></div>
    </header>
    <nav className="module-nav" aria-label="Navigasi Persuratan"><div className="module-nav-label"><span>MENU MODUL</span><small>{visibleNav.length} layanan</small></div><div className="module-nav-list">{visibleNav.map(({label,icon:Icon,key})=><button key={key} className={`module-nav-item ${page===key?'active':''}`} aria-current={page===key?'page':undefined} onClick={()=>setPage(key)}><Icon size={17}/><span>{label}</span></button>)}</div></nav>
    <main className="main-area">
      <div className="section-heading"><div><span className="eyebrow">WORKSPACE · PERSURATAN DIGITAL</span><h2>{nav.find(n=>n.key===page)?.label||'Persuratan Digital'}</h2><p>{pageDescriptions[page]}</p></div><div className="heading-meta"><span className="module-status"><i/> Administrasi sekolah</span><span className="role-chip">{role?roleLabels[role]:person?.role||'Pengguna'}</span></div></div>
      <section className="content" key={page}>
        {loading?<div className="loading-grid"><div/><div/><div/><div/></div>:!role?<div className="setup-layout">
          <div className="setup-intro">
            <div className="setup-icon"><ShieldCheck size={25}/></div>
            <span className="setup-eyebrow">{roleSourceMigrationError?'MIGRASI ROLE':rolePermissionError?'PENYIAPAN DATABASE':sessionRateLimitError?'SESI SEMENTARA DIBATASI':'KONFIGURASI AKUN'}</span>
            <h3>{roleSourceMigrationError?'Migrasi akses peran belum diterapkan':rolePermissionError?'Izin tabel Persuratan belum diterapkan':sessionRateLimitError?'Pembaruan sesi sedang dibatasi':'Role Persuratan belum dikonfigurasi'}</h3>
            <p>{roleSourceMigrationError?'Jalankan migrasi role terbaru agar hak akses Persuratan mengikuti profil Super App secara otomatis.':rolePermissionError?'Supabase menolak akses ke tabel Persuratan. Terapkan grant tabel, lalu coba muat ulang.':sessionRateLimitError?'Supabase membatasi permintaan sesi sementara. Data yang sudah tampil dipertahankan; tunggu sebentar sebelum mencoba lagi.':'Akun Super App belum aktif atau role-nya belum memiliki akses ke Persuratan. Periksa role pada menu Pengguna Super App.'}</p>
            <button className="primary" onClick={()=>loadAll(true)} disabled={loading}><RefreshCw size={16}/> Coba lagi</button>
          </div>
          <div className="setup-details">
            {roleSourceMigrationError?<div className="setup-step"><span>01</span><div><b>Jalankan migrasi akses role</b><p>SQL akan memakai public.profiles sebagai sumber tunggal role dan menerapkan hak akses sesuai peran.</p><a className="setup-download" href="/Persuratan/supabase/003_superapp_role_access.sql" download>Unduh migrasi akses role <ChevronRight size={15}/></a></div></div>:rolePermissionError?<div className="setup-step"><span>01</span><div><b>Terapkan izin database</b><p>Di Supabase SQL Editor, jalankan skrip grant tabel Persuratan. RLS tetap membatasi akses sesuai role.</p><a className="setup-download" href="/Persuratan/supabase/002_persuratan_table_grants.sql" download>Unduh SQL izin tabel <ChevronRight size={15}/></a></div></div>:sessionRateLimitError?<div className="setup-step"><span>01</span><div><b>Tunggu pembatasan berakhir</b><p>Permintaan refresh tidak diulang terus-menerus. Sesi yang masih valid tetap digunakan.</p></div></div>:<div className="setup-step"><span>01</span><div><b>Periksa akun Super App</b><p>Hanya profil aktif dengan role yang diizinkan yang mendapat akses. Pengguna nonaktif dan pending tetap dibatasi.</p></div></div>}
            <div className="setup-step"><span>02</span><div><b>Coba muat ulang setelah perbaikan</b><p>Setelah query berhasil atau jeda rate limit selesai, tekan “Coba lagi”.</p></div></div>
            {error&&<div className="setup-error"><span>Detail error</span><code>{error}</code></div>}
          </div>
        </div>:<>
        {error&&<div className="error" role="alert">{error}</div>}
        {page==='dashboard'&&<><div className="welcome"><div><span className="eyebrow light">SUPER APP · {schoolSettings?.school_name||'SMAN 7 MAROS'}</span><h1>Persuratan Digital</h1><p>Pantau pengajuan, persetujuan, surat terbit, dan arsip administrasi sekolah dalam satu tempat.</p></div><div className="welcome-icon"><span className="welcome-art-icon"><Sparkles size={22}/></span><strong>Administrasi surat</strong><small>Terstruktur & terdokumentasi</small><span className="welcome-bars"><i/><i/><i/><i/><i/></span></div></div><div className="stat-grid">{stats.map(([label,value,Icon],i)=><div className="stat-card" style={{'--delay':`${i*70}ms`} as CSSProperties} key={label}><div className="stat-top"><span>{label}</span><div className="stat-icon"><Icon size={19}/></div></div><strong>{value}</strong><small>{isAdmin?'Seluruh pengguna':'Ajuan milik Anda'}</small></div>)}</div>{pendingDownloadCount>0&&<div className="letter-expiry-alert" role="status"><Bell size={18}/><span><b>{isAdmin?'Pantau surat selesai yang belum diunduh':'Segera unduh surat Anda'}</b>{pendingDownloadCount===1?' Ada 1 surat selesai yang belum diunduh.':' Ada '+pendingDownloadCount+' surat selesai yang belum diunduh.'} Surat dihapus otomatis 48 jam setelah diterbitkan/disetujui final.</span></div>}<div className="panel"><div className="panel-head"><div><h3>{isAdmin?'Pengajuan terbaru seluruh pengguna':'Pengajuan terbaru'}</h3><p>{isAdmin?'Aktivitas pengajuan surat dari seluruh pengguna':'Aktivitas surat yang Anda ajukan'}</p></div><button className="text-btn" onClick={()=>setPage('requests')}>Lihat semua <ChevronRight size={16}/></button></div><RequestTable rows={dashboardRequests.slice(0,5)} onSubmit={submitRequest} onReview={review} onIssue={openIssue} onPrint={printLetter} onPreview={openPreview} onEdit={editRequest} ownerId={session.user.id} role={role} now={expiryClock}/></div></>}
        {page==='create'&&role!=='pemohon'&&<div className="request-create-layout">
          <div className="panel form-panel">
            <div className="panel-head"><div><h3>{requestDraftId?'Perbarui pengajuan surat':'Buat pengajuan surat'}</h3><p>Pilih format dan lengkapi informasi yang dibutuhkan.</p></div><FilePlus2 className="panel-symbol"/></div>
            <form onSubmit={createRequest} className="form-grid request-form">
              <label className="span-2">Format surat
                <select value={selectedTemplate} onChange={event=>{
                  const nextTemplate=requestableTemplates.find(template=>template.id===event.target.value)
                  setSelectedTemplate(event.target.value)
                  setRequestData(Object.fromEntries((nextTemplate?.fields_schema||[])
                    .filter(field=>{
                      const normalized=field.name.toLocaleLowerCase('id-ID')
                      return field.type==='auto_user'||USER_TOKEN_NAMES.has(normalized)||SCHOOL_TOKEN_NAMES.has(normalized)||BURSAR_TOKEN_NAMES.has(normalized)||SUBJECT_TOKEN_NAMES.has(normalized)
                    })
                    .map(field=>{
                      const normalized=field.name.toLocaleLowerCase('id-ID')
                      const subject=selectedSubject??(role==='guru_staf'?selfSubject:null)
                      const subjectValue=subjectTokenValues(subject)[normalized]
                      const value=SCHOOL_TOKEN_NAMES.has(normalized)
                        ? (normalized==='nama_kepala_sekolah'||normalized==='nip_kepala_sekolah'
                          ?schoolOfficerTokenValue(normalized,schoolSettings,signatories)
                          :schoolProfileTokenValue(normalized,schoolSettings))
                        : BURSAR_TOKEN_NAMES.has(normalized)
                          ?schoolOfficerTokenValue(normalized,schoolSettings,signatories)
                          : subjectValue??(normalized==='nama'?myName:normalized==='nip'?myNip:normalized==='jabatan'?myPosition:'')
                      return [field.name,value]
                    })))
                  setPersonFields({})
                  setForm(previous=>({...previous,subject:nextTemplate?.name||''}))
                }} required>
                  <option value="">Pilih format surat</option>
                  {requestDraftId&&selectedTemplateRecord?.is_active===false&&<option value={selectedTemplateRecord.id}>{selectedTemplateRecord.name} (format nonaktif - pengajuan lama)</option>}
                  {requestableTemplates.map(template=><option key={template.id} value={template.id}>{template.name}</option>)}
                </select>
                {!requestableTemplates.length&&<small>Belum ada template aktif yang diizinkan untuk peran Anda. Hubungi Administrator atau Operator Persuratan.</small>}
              </label>
              {!selectedTemplateRecord?.hide_requester_identity&&<div className="requester-identity-card span-2">
                <span className="requester-identity-icon"><UserRound size={18}/></span>
                <div><small>IDENTITAS PENGAJU · OTOMATIS</small><strong>{myName||'Memuat identitas...'}</strong><span>{[myNip,myPosition].filter(Boolean).join(' · ')||'Data akun terhubung melalui Data Induk'}</span></div>
              </div>}
              {selectedTemplateRecord&&canSearchLetterSubjects&&<div className="letter-subject-picker span-2">
                <label htmlFor="letter-subject-search">Subjek surat (opsional) · Cari Siswa / Pegawai</label>
                <input id="letter-subject-search" type="search" value={subjectSearch} onChange={event=>{const value=event.target.value;setSubjectSearch(value);if(value.trim().length<2){setSubjectOptions([]);setSubjectLoading(false);setSubjectError('')}}} placeholder="Cari nama, NIS, NISN, NIP, atau nomor HP"/>
                {subjectLoading&&<small role="status">Mencari data subjek...</small>}
                {subjectError&&<small className="letter-subject-error" role="alert">Data auto-fill subjek: {subjectError}</small>}
                {subjectOptions.length>0&&<div className="letter-subject-results" role="listbox" aria-label="Hasil pencarian subjek">{subjectOptions.map(subject=><button type="button" role="option" aria-selected={selectedSubject?.id===subject.id} key={`${subject.kind}:${subject.id}`} onClick={()=>chooseSubject(subject)}><b>{subject.full_name}</b><span>{subject.kind==='student'?'Siswa':'Pegawai'} · {[subject.nisn||subject.nis||subject.nip,subject.class_name].filter(Boolean).join(' · ')}</span></button>)}</div>}
                {selectedSubject&&<div className="letter-selected-subject"><span>Subjek terpilih: <b>{selectedSubject.full_name}</b> · {selectedSubject.kind==='student'?'Siswa':'Pegawai'}</span><button type="button" className="secondary" onClick={()=>chooseSubject(null)}>Hapus subjek</button></div>}
                {!selectedSubject&&role==='guru_staf'&&selfSubject&&<small>Identitas guru/tendik akun Anda tersedia untuk auto-fill token.</small>}
                {!selectedSubject&&role==='guru_staf'&&!selfSubject&&subjectError&&<small className="letter-subject-error" role="alert">Identitas akun sendiri tidak dapat dimuat: {subjectError}</small>}
              </div>}
              <label className="span-2">Perihal pengajuan<input value={form.subject||''} onChange={event=>setForm(previous=>({...previous,subject:event.target.value}))} placeholder="Perihal surat" required/></label>
              <label className="tte-request-toggle span-2">
                <input type="checkbox" checked={requestTteKepsek} onChange={event=>setRequestTteKepsek(event.target.checked)}/>
                <span>File ini diminta untuk di TTE</span>
                <small>Aktifkan jika dokumen memerlukan kode TTE Kepala Sekolah. Pilihan ini tersimpan pada draft dan pengajuan.</small>
              </label>
              {(selectedTemplateRecord?.fields_schema||[])
                .filter(field=>!selectedTemplateRecord?.hide_requester_identity
                  ||(field.type!=='auto_user'&&!USER_TOKEN_NAMES.has(field.name.toLocaleLowerCase('id-ID'))))
                .map(renderTemplateField)}
              {selectedTemplateRecord?.requires_principal_approval&&<p className="letter-approval-hint span-2">Format ini memerlukan persetujuan Kepala Sekolah setelah pemeriksaan Kepala Tata Usaha.</p>}
              <div className="span-2 form-actions">
                <button type="button" className="secondary" onClick={()=>{setRequestDraftId(null);setRequestTteKepsek(false);setSelectedSubject(null);setRequestSubjectIdentity(null);setPage('requests')}}>Batal</button>
                <button type="submit" className="secondary" value="draft" disabled={busy||!profileReady}>Simpan Draft</button>
                <button type="submit" className="primary" value="submit" disabled={busy||!profileReady||!selectedTemplate}>Kirim Pengajuan <Send size={16}/></button>
              </div>
            </form>
          </div>
          <aside className="panel request-live-preview">
            <div className="panel-head"><div><h3>Pratinjau surat</h3><p>Berubah langsung mengikuti isian.</p></div><span className="live-preview-badge"><i/> LIVE</span></div>
            <div className="request-preview-letterhead-control"><SchoolLetterheadPicker value={letterheadSlot} onChange={setLetterheadSlot}/></div>
            {selectedTemplateRecord?<FitLetterPreview
              paperSize={normalizePaperSize(selectedTemplateRecord.page_settings?.size)}
              marginsMm={normalizePageMargins(selectedTemplateRecord.page_settings?.margins_mm)}
              watermark="KONSEP / BELUM BERNOMOR"
              html={`${makeLetterheadHtml(schoolSettings,letterheadSlot,selectedTemplateRecord.page_settings?.logo_position||'top')}<article class="letter-template-body">${livePreviewHtml}</article>`}
              className="request-fit-preview"
            />:<div className="letter-preview-empty"><FileText size={28}/><strong>Pilih format surat</strong><span>Pratinjau dokumen akan muncul di sini.</span></div>}
          </aside>
        </div>}
        {page==='requests'&&<DataPanel title="Daftar pengajuan surat" subtitle={role==='administrator'?'Pantau seluruh pengajuan atau batasi ke ajuan milik Anda.':'Pantau status dan riwayat pengajuan surat.'} search={search} setSearch={setSearch} action={role!=='pemohon'?()=>setPage('create'):undefined} actionLabel="Ajukan surat">
          {role==='administrator'&&<div className="request-scope-tabs" role="group" aria-label="Filter pengajuan">
            <button type="button" className={requestScope==='all'?'active':''} onClick={()=>setRequestScope('all')}>Semua Pengajuan</button>
            <button type="button" className={requestScope==='mine'?'active':''} onClick={()=>setRequestScope('mine')}>Ajuan Saya</button>
          </div>}
          <RequestTable rows={role==='administrator'&&requestScope==='mine'?ownVisibleRequests:role==='pemohon'||role==='guru_staf'?ownVisibleRequests:visibleRequests} onSubmit={submitRequest} onReview={review} onIssue={openIssue} onPrint={printLetter} onPreview={openPreview} onEdit={editRequest} ownerId={session.user.id} role={role} now={expiryClock}/>
        </DataPanel>}
        {page==='approvals'&&<DataPanel title="Pemeriksaan dan persetujuan" subtitle="Tinjau pengajuan yang menunggu keputusan administratif." search={search} setSearch={setSearch}>
          <div className="request-scope-tabs" role="group" aria-label="Filter antrean persetujuan">
            <button type="button" className={approvalQueueFilter==='all'?'active':''} onClick={()=>{setApprovalQueueFilter('all');setSelectedSklTteRequestIds([])}}>Semua persetujuan</button>
            <button type="button" className={approvalQueueFilter==='skl_tte'?'active':''} onClick={()=>{setApprovalQueueFilter('skl_tte');setSelectedSklTteRequestIds([])}}>Antrean TTE SKL ({sklTteApprovalRequests.length})</button>
          </div>
          {approvalQueueFilter==='skl_tte'&&<div className="request-scope-tabs" role="group" aria-label="Aksi massal TTE SKL">
            <label><input type="checkbox" checked={allDisplayedSklTteSelected} onChange={event=>setSelectedSklTteRequestIds(event.target.checked?displayedApprovalRequests.map(request=>request.id):[])}/> Pilih semua antrean</label>
            {['kepala_tu','administrator'].includes(role??'')&&<button type="button" className="primary" disabled={busy||!selectedSklTteRequests.length} onClick={()=>void bulkApproveSklTteRequests()}>Setujui SKL Terpilih ({selectedSklTteRequests.length})</button>}
            {role==='kepala_sekolah'&&<button type="button" className="primary" disabled={busy||!selectedSklTteRequests.length} onClick={()=>void bulkSignSklTteRequests()}>TTE SKL Terpilih ({selectedSklTteRequests.length})</button>}
          </div>}
          <RequestTable rows={displayedApprovalRequests} onSubmit={submitRequest} onReview={review} onIssue={openIssue} onPreview={openPreview} onPrint={printLetter} ownerId={session.user.id} role={role} now={expiryClock}
            selection={approvalQueueFilter==='skl_tte'?{
              selectedIds:selectedSklTteRequestIds,
              onToggle:id=>setSelectedSklTteRequestIds(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id]),
            }:undefined}/>
        </DataPanel>}
        {page==='issued'&&<DataPanel title="Surat terbit" subtitle="Dokumen yang telah memperoleh nomor atau disetujui tanpa nomor." search={search} setSearch={setSearch}><RequestTable rows={roleScopedRequests.filter(r=>r.status==='issued'||isFinalNoNumberApproval(r))} onSubmit={submitRequest} onReview={review} onIssue={openIssue} onPrint={printLetter} onPreview={openPreview} ownerId={session.user.id} role={role} now={expiryClock}/></DataPanel>}
        {page==='archive'&&<DataPanel title="Arsip digital" subtitle="Arsip surat terbit dan dokumen administrasi." search={search} setSearch={setSearch}><RequestTable rows={roleScopedRequests.filter(r=>['issued','archived'].includes(r.status)||isFinalNoNumberApproval(r))} onSubmit={submitRequest} onReview={review} onIssue={openIssue} onPrint={printLetter} onPreview={openPreview} ownerId={session.user.id} role={role} now={expiryClock}/></DataPanel>}
        {page==='templates'&&<div className="panel"><div className="panel-head"><div><h3>{canManageTemplates?'Manajemen format surat':'Format surat tersedia'}</h3><p>{canManageTemplates?'Kelola, impor, dan atur template dinamis yang digunakan pada pengajuan.':'Format aktif yang dapat dipilih saat membuat pengajuan.'}</p></div>{canManageTemplates&&<button className="primary" onClick={openNewTemplate}><Upload size={17}/> Upload & Buat Format Surat</button>}</div><div className="template-grid">{(canManageTemplates?templates:activeTemplates.filter(template=>canUseAllTemplates||template.available_to_teacher!==false)).map(template=><div className={`template-card${template.is_active===false?' is-inactive':''}`} key={template.id}><div className="template-icon"><FileText/></div><h4>{template.name}</h4><p>{template.description||'Format surat sekolah'}</p><span className="soft-tag">{template.category?.name||'Umum'}</span><div className="template-access-tags"><span className={`soft-tag${template.available_to_teacher===false?' is-restricted':''}`}>{template.available_to_teacher===false?'Khusus TU & Administrator':'Guru / Staf diizinkan'}</span>{template.hide_requester_identity&&<span className="soft-tag">Tanpa identitas pengaju</span>}</div>{canManageTemplates&&<div className="template-actions"><button type="button" className="secondary" onClick={()=>editTemplate(template)}><Pencil size={14}/> Edit</button><button type="button" className="secondary" onClick={()=>duplicateTemplate(template)}><Copy size={14}/> Duplikat</button>{template.is_active!==false?<button type="button" className="template-disable" onClick={()=>void deactivateTemplate(template)}><Trash2 size={14}/> Nonaktifkan</button>:<button type="button" className="secondary" onClick={()=>void activateTemplate(template)}><Check size={14}/> Aktifkan</button>}</div>}</div>)}</div>{!templates.length&&<div className="table-empty"><FileText size={25}/><b>Belum ada template di database</b><span>Administrator atau Operator dapat mengunggah format DOCX/PDF.</span></div>}</div>}
        {page==='incoming'&&<DataPanel title="Surat masuk" subtitle="Catat surat yang diterima sekolah." search={search} setSearch={setSearch} action={()=>{setForm({});setModal({type:'incoming'})}} actionLabel="Catat surat masuk"><div className="simple-list">{incoming.filter(x=>!search||`${x.external_number} ${x.sender} ${x.subject}`.toLowerCase().includes(search.toLowerCase())).map(x=><div className="simple-row" key={x.id}><div className="template-icon"><Inbox/></div><div className="grow"><b>{x.subject}</b><small>{x.external_number} · {x.sender} · {x.received_date}</small></div><span className="soft-tag">{x.follow_up_status}</span></div>)}</div></DataPanel>}
        {page==='outgoing'&&<DataPanel title="Surat keluar resmi" subtitle="Surat terbit dari alur pengajuan dan pencatatan surat keluar." search={search} setSearch={setSearch}>
          <h4 className="outgoing-section-title">Surat dari pengajuan</h4>
          <RequestTable rows={roleScopedRequests.filter(request=>
            (request.status==='issued'||isFinalNoNumberApproval(request))
            &&(!search||`${request.request_code} ${request.subject} ${request.requester_name} ${request.status}`.toLowerCase().includes(search.toLowerCase()))
          )} onSubmit={submitRequest} onReview={review} onIssue={openIssue} onPrint={printLetter} onPreview={openPreview} ownerId={session.user.id} role={role} now={expiryClock}/>
          <h4 className="outgoing-section-title">Pencatatan surat keluar</h4>
          <div className="simple-list">{outgoing.filter(item=>{
            const query=search.toLocaleLowerCase('id-ID')
            return !query||`${item.external_number||''} ${item.recipient} ${item.subject} ${item.delivery_status}`.toLocaleLowerCase('id-ID').includes(query)
          }).map(item=>{
            const linkedRequest=requests.find(request=>{
              const issued=Array.isArray(request.letter_issued)?request.letter_issued[0]:request.letter_issued
              return issued?.id===item.issued_id
            })
            return <div className="simple-row" key={item.id}><div className="template-icon"><Mail/></div><div className="grow"><b>{item.subject}</b><small>{item.external_number||'Tanpa nomor'} · {item.recipient} · {item.letter_date}</small></div><span className="soft-tag">{item.delivery_status}</span><div className="row-actions">{linkedRequest&&<><button type="button" title="Pratinjau surat keluar" aria-label="Pratinjau surat keluar" onClick={()=>openPreview(linkedRequest)}><Eye size={16}/></button>{isRequestExpiryEligible(linkedRequest)&&<button type="button" title="Cetak surat keluar" aria-label="Cetak surat keluar" onClick={()=>printLetter(linkedRequest)}><Printer size={16}/></button>}</>}{item.attachment_path&&<button type="button" title="Buka lampiran" aria-label="Buka lampiran" onClick={()=>void downloadOutgoingAttachment(item.attachment_path!)}><Download size={16}/></button>}</div></div>
          })}</div>
          {!outgoing.length&&<p className="muted">Belum ada pencatatan surat keluar terpisah.</p>}
        </DataPanel>}
        {page==='agenda'&&<div className="panel letter-agenda-panel">
         <div className="panel-head"><div><h3>Buku Agenda Surat Masuk & Keluar</h3><p>Rekap metadata surat masuk, surat terbit, dan SKL ber-TTE yang dapat Anda akses.</p></div><div className="letter-agenda-actions"><button type="button" className="secondary" onClick={exportAgendaCsv}><Download size={16}/> Ekspor CSV</button><button type="button" className="secondary" onClick={()=>window.print()}><Printer size={16}/> Cetak</button></div></div>
         <div className="letter-agenda-filters">
           <label>Bulan<select value={agendaMonth} onChange={event=>setAgendaMonth(event.target.value)}><option value="all">Semua bulan</option>{INDONESIAN_MONTHS.map((month,index)=><option key={month} value={String(index+1)}>{month}</option>)}</select></label>
           <label>Tahun<select value={agendaYear} onChange={event=>setAgendaYear(event.target.value)}><option value="all">Semua tahun</option>{agendaYears.map(year=><option key={year} value={year}>{year}</option>)}</select></label>
           <label>Kategori<select value={agendaCategory} onChange={event=>setAgendaCategory(event.target.value)}><option value="all">Semua kategori</option>{agendaCategories.map(category=><option key={category} value={category}>{category}</option>)}</select></label>
           <label className="letter-agenda-search">Cari<input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Nomor, perihal, pihak..."/></label>
         </div>
         <div className="table-wrap"><table className="letter-agenda-table"><thead><tr><th>Tanggal</th><th>Jenis</th><th>Nomor / Perihal</th><th>Kategori</th><th>Pihak terkait</th><th>Status</th></tr></thead><tbody>
           {filteredAgendaRows.map(row=><tr key={row.id}><td>{new Date(`${row.date.slice(0,10)}T12:00:00`).toLocaleDateString('id-ID',{dateStyle:'medium'})}</td><td>{row.kind}</td><td><b>{row.number||'Nomor belum tercatat'}</b><small>{row.subject}</small></td><td>{row.category}</td><td>{row.party}</td><td><span className="soft-tag">{row.status}</span></td></tr>)}
         </tbody></table>{!filteredAgendaRows.length&&<div className="table-empty"><BookOpen size={25}/><b>Belum ada agenda pada filter ini</b><span>Periksa kembali bulan, tahun, atau kategori.</span></div>}</div>
        </div>}
        {page==='dispositions'&&<DataPanel title="Disposisi surat masuk" subtitle="Teruskan instruksi kepada petugas dan pantau tindak lanjut surat masuk." search={search} setSearch={setSearch} action={canManageDispositions&&incoming.length?()=>{setDispositionDraft({incoming_id:'',assigned_to:'',instruction:'',due_date:''});setModal({type:'disposition'})}:undefined} actionLabel="Buat Disposisi">
          <div className="disposition-list">
            {filteredDispositions.map(disposition=>{
              const linkedLetter=incoming.find(item=>item.id===disposition.incoming_id)
              const assignedName=disposition.assigned_to===session.user.id
                ?'Anda'
                :dispositionAssignees.find(item=>item.user_id===disposition.assigned_to)?.full_name||'Staf Tata Usaha'
              const edit=dispositionEdits[disposition.id]??{
                status:disposition.status,
                follow_up_note:disposition.follow_up_note??'',
              }
              const canUpdate=canManageDispositions||(role==='staf_tu'&&disposition.assigned_to===session.user.id)
              return <article className="disposition-card" key={disposition.id}>
                <div className="disposition-card-heading">
                  <div className="disposition-letter">
                    <span className="template-icon"><Inbox size={18}/></span>
                    <div><b>{linkedLetter?.subject||'Surat masuk tidak tersedia'}</b><small>{linkedLetter?`${linkedLetter.external_number} · ${linkedLetter.sender} · ${linkedLetter.received_date}`:'Detail surat masuk tidak dapat dimuat.'}</small></div>
                  </div>
                  <span className={`soft-tag disposition-status disposition-status-${disposition.status}`}>{dispositionStatusLabels[disposition.status]}</span>
                </div>
                <p className="disposition-instruction"><b>Instruksi:</b> {disposition.instruction}</p>
                <p className="disposition-meta">Penerima: {assignedName}{disposition.due_date?` · Batas tindak lanjut: ${new Date(`${disposition.due_date}T00:00:00`).toLocaleDateString('id-ID')}`:''}</p>
                <button type="button" className="secondary disposition-print-button" disabled={printing||!linkedLetter} onClick={()=>printDisposition(disposition)}><Printer size={16}/> Cetak Lembar Disposisi</button>
                {canUpdate&&<div className="disposition-follow-up">
                  <label>Status disposisi
                    <select value={edit.status} disabled={busy} onChange={event=>setDispositionEdits(previous=>({...previous,[disposition.id]:{...edit,status:event.target.value as DispositionStatus}}))}>
                      {Object.entries(dispositionStatusLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <label>Catatan tindak lanjut
                    <textarea rows={2} value={edit.follow_up_note} disabled={busy} onChange={event=>setDispositionEdits(previous=>({...previous,[disposition.id]:{...edit,follow_up_note:event.target.value}}))} placeholder="Catat hasil atau langkah berikutnya"/>
                  </label>
                  <button type="button" className="secondary" disabled={busy||(edit.status==='completed'&&!edit.follow_up_note.trim())} onClick={()=>void updateDisposition(disposition)}>{busy?'Menyimpan...':'Simpan Tindak Lanjut'}</button>
                </div>}
                {!canUpdate&&disposition.follow_up_note&&<p className="disposition-meta"><b>Tindak lanjut:</b> {disposition.follow_up_note}</p>}
              </article>
            })}
            {!filteredDispositions.length&&<div className="table-empty"><BookOpen size={25}/><b>{dispositions.length?'Tidak ada disposisi yang cocok':'Belum ada disposisi'}</b><span>{canManageDispositions&&incoming.length?'Pilih “Buat Disposisi” untuk meneruskan surat masuk.':'Disposisi yang dapat Anda akses akan muncul di sini.'}</span></div>}
            {canManageDispositions&&!incoming.length&&<p className="muted">Belum ada surat masuk yang dapat didisposisikan. Catat surat masuk terlebih dahulu.</p>}
          </div>
        </DataPanel>}
        </>}
      </section>
    </main>
    {toast&&<div className="toast"><Check size={17}/>{toast}</div>}
    {modal?.type==='template'&&<Modal title={editingTemplateId?'Edit Format Surat':'Upload & Buat Format Surat'} className="template-modal" close={()=>setModal(null)}>
      <form className="template-studio" onSubmit={createTemplate}>
        <div className="template-studio-fields">
          <label>Nama format<input required value={form.name||''} onChange={event=>setForm(previous=>({...previous,name:event.target.value}))}/></label>
          <label>Deskripsi<input value={form.description||''} onChange={event=>setForm(previous=>({...previous,description:event.target.value}))}/></label>
          <label>Kategori<select required={form.requires_number!=='false'} value={form.category_id||''} onChange={event=>setForm(previous=>({...previous,category_id:event.target.value}))}><option value="">{form.requires_number==='false'?'Umum':'Pilih kategori surat'}</option>{categories.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label className="template-approval-toggle"><input type="checkbox" checked={form.requires_principal_approval==='true'} onChange={event=>setForm(previous=>({...previous,requires_principal_approval:String(event.target.checked)}))}/> Memerlukan persetujuan Kepala Sekolah</label>
          <label className="template-approval-toggle"><input type="checkbox" checked={form.requires_number!=='false'} onChange={event=>setForm(previous=>({...previous,requires_number:String(event.target.checked)}))}/> Memerlukan penerbitan nomor surat</label>
          <label className="template-approval-toggle"><input type="checkbox" checked={form.is_active!=='false'} onChange={event=>setForm(previous=>({...previous,is_active:String(event.target.checked)}))}/> Format aktif</label>
          <label className="template-approval-toggle"><input type="checkbox" checked={form.available_to_teacher!=='false'} onChange={event=>setForm(previous=>({...previous,available_to_teacher:String(event.target.checked)}))}/> Tersedia untuk Guru / Staf</label>
          <label className="template-approval-toggle"><input type="checkbox" checked={form.hide_requester_identity==='true'} onChange={event=>setForm(previous=>({...previous,hide_requester_identity:String(event.target.checked)}))}/> Tanpa identitas pengaju (dokumen kelembagaan / SK)</label>
          <label>Margin atas (mm)<input type="number" min="0" max="80" step="0.5" value={form.margin_top_mm||'18'} onChange={event=>setForm(previous=>({...previous,margin_top_mm:event.target.value}))}/></label>
          <label>Margin kanan (mm)<input type="number" min="0" max="80" step="0.5" value={form.margin_right_mm||'17'} onChange={event=>setForm(previous=>({...previous,margin_right_mm:event.target.value}))}/></label>
          <label>Margin bawah (mm)<input type="number" min="0" max="80" step="0.5" value={form.margin_bottom_mm||'18'} onChange={event=>setForm(previous=>({...previous,margin_bottom_mm:event.target.value}))}/></label>
          <label>Margin kiri (mm)<input type="number" min="0" max="80" step="0.5" value={form.margin_left_mm||'17'} onChange={event=>setForm(previous=>({...previous,margin_left_mm:event.target.value}))}/></label>
          <label className="template-file-upload"><Upload size={17}/><span>Unggah format DOCX / PDF</span><input type="file" accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={busy} onChange={event=>{void importTemplateFile(event.target.files?.[0]??null);event.target.value=''}}/></label>
          {templateSourceFilePath&&<small className="template-source-path">File sumber tersimpan: {templateSourceFilePath.split('/').pop()}</small>}
        </div>
        <section className="template-tagging-studio">
          <div className="template-studio-section-head"><div><strong>Tagging Studio</strong><small>Pilih teks di editor lalu sisipkan token untuk menjadikannya variabel.</small></div><Settings2 size={18}/></div>
          <div className="template-token-groups">{TEMPLATE_TOKEN_GROUPS.map(group=><div className="template-token-group" key={group.label}><strong>{group.label}</strong><div className="template-token-buttons">{group.tokens.map(token=><button type="button" key={`${group.label}:${token}`} onClick={()=>insertTemplateToken(token)}>{`{${token}}`}</button>)}</div></div>)}</div>
          <div className="template-custom-token"><input value={tokenDraft} onChange={event=>setTokenDraft(event.target.value)} placeholder="nama_variabel_kustom"/><button type="button" className="secondary" onClick={()=>{const token=tokenDraft.trim().replace(/[^a-zA-Z0-9_]/g,'_');if(token){insertTemplateToken(token);setTokenDraft('')}}}>Sisipkan token kustom</button></div>
        </section>
        <div className="template-studio-workspace">
          <div className="template-editor-column">
            <label className="template-html-editor">Editor HTML surat<textarea ref={templateHtmlRef} rows={13} required value={form.html_content||''} onChange={event=>{const html=event.target.value;setForm(previous=>({...previous,html_content:html}));setTemplateFields(detectTemplateFields(html,templateFields))}} placeholder="<p>Nomor: {nomor_surat}</p><p>Hal: {perihal}</p>"/></label>
            <div className="template-schema-editor">
              <div className="template-studio-section-head"><div><strong>Skema field otomatis</strong><small>Token dalam kurung kurawal dideteksi otomatis.</small></div><span>{templateFields.length} variabel</span></div>
              {templateFields.length?templateFields.map((field,index)=><div className="template-field-schema" key={`${field.name}-${index}`}>
                <strong>{`{${field.name}}`}</strong>
                <input aria-label={`Label ${field.name}`} value={field.label} onChange={event=>updateTemplateField(index,{label:event.target.value})}/>
                <select aria-label={`Tipe ${field.name}`} value={field.type||'text'} onChange={event=>updateTemplateField(index,{type:event.target.value as TemplateField['type']})}>
                    <option value="text">Teks</option><option value="textarea">Paragraf</option><option value="date">Tanggal</option><option value="time">Waktu</option><option value="auto_user">Identitas akun</option><option value="auto_school">Data Kepala Sekolah</option><option value="kepala_tu_only">Kepala TU</option><option value="student">Pilih siswa</option><option value="teacher">Pilih guru</option>
                </select>
                  <label><input type="checkbox" checked={field.required!==false} disabled={field.type==='auto_user'||field.type==='auto_school'||field.type==='kepala_tu_only'||TU_COMPLETABLE_TOKEN_NAMES.has(field.name.toLocaleLowerCase('id-ID'))} onChange={event=>updateTemplateField(index,{required:event.target.checked})}/> Wajib</label>
              </div>):<p className="hint">Belum ada token. Sisipkan token untuk membuat field pengajuan secara otomatis.</p>}
            </div>
          </div>
          <div className="template-preview-column">
            <div className="template-studio-section-head"><div><strong>Pratinjau {normalizePaperSize(form.paper_size)}</strong><small>Kop dan isi surat mengikuti pilihan.</small></div><Eye size={18}/></div>
            <div className="template-preview-controls">
              <label><span>Ukuran kertas</span><select aria-label="Ukuran kertas pratinjau" value={normalizePaperSize(form.paper_size)} onChange={event=>setForm(previous=>({...previous,paper_size:normalizePaperSize(event.target.value)}))}><option value="A4">A4 · 210 × 297 mm</option><option value="F4">F4 / Folio · 215 × 330 mm</option></select></label>
              <label><span>Kop surat</span><select aria-label="Pilih kop surat untuk pratinjau" value={letterheadSlot} onChange={event=>setLetterheadSlot(event.target.value as LetterheadSlot)}><option value="1">Kop Surat 1</option><option value="2">Kop Surat 2</option><option value="3">Kop Surat 3</option></select></label>
              <label><span>Tampilan kop{letterheadSlot==='2'&&logoPosition!=='none'?' · Kop 2 tetap kiri-kanan':''}</span><select aria-label="Pilih tampilan kop surat" value={logoPosition} title={letterheadSlot==='2'?'Kop Surat 2 menggunakan susunan dua logo kiri-kanan.':''} onChange={event=>setLogoPosition(event.target.value as LogoPosition)}><option value="top" disabled={letterheadSlot==='2'}>Kop · logo di atas</option><option value="left" disabled={letterheadSlot==='2'}>Kop · logo di kiri</option><option value="none">Tanpa kop surat</option></select></label>
            </div>
            <FitLetterPreview paperSize={normalizePaperSize(form.paper_size)} marginsMm={normalizePageMargins({
              top:Number(form.margin_top_mm),right:Number(form.margin_right_mm),bottom:Number(form.margin_bottom_mm),left:Number(form.margin_left_mm),
            })} html={`${makeLetterheadHtml(schoolSettings,letterheadSlot,logoPosition)}<article class="letter-template-body">${renderTemplateContent(form.html_content||'',{
              nama_kepala_sekolah:schoolOfficerTokenValue('nama_kepala_sekolah',schoolSettings,signatories),
              nip_kepala_sekolah:schoolOfficerTokenValue('nip_kepala_sekolah',schoolSettings,signatories),
              nama_bendahara:schoolOfficerTokenValue('nama_bendahara',schoolSettings,signatories),
              nip_bendahara:schoolOfficerTokenValue('nip_bendahara',schoolSettings,signatories),
            },templateFields,form.hide_requester_identity==='true')}</article>`} className="template-studio-preview"/>
          </div>
        </div>
        <div className="form-actions"><button type="button" className="secondary" onClick={()=>setModal(null)}>Batal</button><button type="submit" className="primary" disabled={busy||!canManageTemplates}>{busy?'Menyimpan...':'Simpan Format Surat'}</button></div>
      </form>
    </Modal>}
    {modal?.type==='incoming'&&<Modal title="Catat surat masuk" close={()=>setModal(null)}><form className="modal-form" onSubmit={createIncoming}><label>Nomor surat<input required value={form.external_number||''} onChange={e=>setForm({...form,external_number:e.target.value})}/></label><label>Asal surat<input required value={form.sender||''} onChange={e=>setForm({...form,sender:e.target.value})}/></label><label>Perihal<input required value={form.subject||''} onChange={e=>setForm({...form,subject:e.target.value})}/></label><label>Tanggal surat<input type="date" value={form.letter_date||''} onChange={e=>setForm({...form,letter_date:e.target.value})}/></label><label>Sifat surat<select value={form.letter_nature||'Biasa'} onChange={e=>setForm({...form,letter_nature:e.target.value})}><option value="Biasa">Biasa</option><option value="Segera">Segera</option><option value="Sangat Segera">Sangat Segera</option><option value="Rahasia">Rahasia</option><option value="Sangat Rahasia">Sangat Rahasia</option></select></label><label>Ringkasan<textarea rows={3} value={form.summary||''} onChange={e=>setForm({...form,summary:e.target.value})}/></label><button className="primary" disabled={busy}>Simpan surat masuk</button></form></Modal>}
    {modal?.type==='disposition'&&<Modal title="Teruskan Disposisi" close={()=>setModal(null)}><form className="modal-form" onSubmit={createDisposition}>
      <label>Surat masuk<select required value={dispositionDraft.incoming_id} onChange={event=>setDispositionDraft(previous=>({...previous,incoming_id:event.target.value}))}><option value="">Pilih surat masuk</option>{incoming.map(item=><option key={item.id} value={item.id}>{item.external_number} · {item.subject}</option>)}</select></label>
      <label>Penerima disposisi<select required value={dispositionDraft.assigned_to} onChange={event=>setDispositionDraft(previous=>({...previous,assigned_to:event.target.value}))}><option value="">Pilih Staf Tata Usaha</option>{dispositionAssignees.map(item=><option key={item.user_id} value={item.user_id}>{item.full_name}</option>)}</select></label>
      {!dispositionAssignees.length&&<p className="hint">Belum ada akun Staf Tata Usaha aktif yang dapat menerima disposisi.</p>}
      <label>Instruksi<textarea required rows={4} value={dispositionDraft.instruction} onChange={event=>setDispositionDraft(previous=>({...previous,instruction:event.target.value}))} placeholder="Tuliskan instruksi atau tindak lanjut yang diperlukan"/></label>
      <label>Batas tindak lanjut<input type="date" value={dispositionDraft.due_date} onChange={event=>setDispositionDraft(previous=>({...previous,due_date:event.target.value}))}/></label>
      <button className="primary" disabled={busy||!dispositionAssignees.length}>{busy?'Mengirim...':'Kirim Disposisi'}</button>
    </form></Modal>}
    {modal?.type==='review'&&reviewRequest&&<Modal title="Review & Tindakan Surat" className="letter-action-modal" close={()=>setModal(null)}>
      <div className="letter-action-preview">{previewDocument?<FitLetterPreview paperSize={previewDocument.paperSize} marginsMm={previewDocument.marginsMm} watermark={previewDocument.isDraft?'KONSEP / BELUM BERNOMOR':''} html={`${previewDocument.header}<article class="letter-template-body">${previewDocument.html}</article>`}/>:<p className="muted">Pratinjau format surat tidak tersedia.</p>}</div>
      {isPrincipalTteManager&&requestWantsPrincipalTte(reviewRequest)&&<PrincipalTteSlotManager
        slots={principalTteSlots}
        selectedSlotIds={selectedTteSlots}
        saving={busy}
        onToggle={(slotId,checked)=>togglePrincipalTteSlot(reviewRequest,slotId,checked)}
        onSave={()=>void savePrincipalTteSlots(reviewRequest)}
      />}
      <form className="modal-form" onSubmit={submitReview}>
        <label>Tindakan
          <select value={reviewDecision} onChange={event=>setReviewDecision(event.target.value as 'approved'|'revision'|'rejected')}>
            <option value="approved">Setujui dan lanjutkan</option><option value="revision">Kembalikan untuk revisi</option><option value="rejected">Tolak pengajuan</option>
          </select>
        </label>
        <label>Catatan {reviewDecision==='approved'?'(opsional)':'(wajib)'}<textarea rows={4} required={reviewDecision!=='approved'} value={reviewNote} onChange={event=>setReviewNote(event.target.value)} placeholder={reviewDecision==='revision'?'Tuliskan bagian yang perlu diperbaiki':reviewDecision==='rejected'?'Tuliskan alasan penolakan':'Catatan untuk pemohon'}/></label>
        <button className="primary" disabled={busy}>{busy?'Menyimpan...':reviewDecision==='approved'?'Setujui Pengajuan':reviewDecision==='revision'?'Kirim untuk Revisi':'Tolak Pengajuan'}</button>
      </form>
    </Modal>}
    {modal?.type==='issue'&&issueRequest&&<Modal title="Setujui & Terbitkan Nomor Surat" className="letter-action-modal" close={()=>setModal(null)}>
      <div className="letter-action-preview">{previewDocument?<FitLetterPreview paperSize={previewDocument.paperSize} marginsMm={previewDocument.marginsMm} watermark={previewDocument.isDraft?'KONSEP / BELUM BERNOMOR':''} html={`${previewDocument.header}<article class="letter-template-body">${previewDocument.html}</article>`}/>:<p className="muted">Pratinjau format surat tidak tersedia.</p>}</div>
      {isPrincipalTteManager&&requestWantsPrincipalTte(issueRequest)&&<PrincipalTteSlotManager
        slots={principalTteSlots}
        selectedSlotIds={selectedTteSlots}
        saving={busy}
        onToggle={(slotId,checked)=>togglePrincipalTteSlot(issueRequest,slotId,checked)}
        onSave={()=>void savePrincipalTteSlots(issueRequest)}
      />}
      <form className="modal-form" onSubmit={submitIssue}>
        {issueEditableFields.length>0&&<div className="letter-issue-office-fields">
          <div className="letter-issue-office-fields-heading"><strong>Hari/tanggal dan tempat</strong><small>Lengkapi sebelum menerbitkan surat. Nilai dari pemohon sudah terisi jika tersedia.</small></div>
          {issueEditableFields.map(field=><label key={field.name}>{field.label} *<input type={field.type==='date'?'date':'text'} required value={issueForm.ktu_fields[field.name]||''} onChange={event=>{
            const value=event.target.value
            setIssueForm(previous=>({...previous,ktu_fields:{...previous.ktu_fields,[field.name]:value}}))
          }}/></label>)}
        </div>}
        <label>Nomor surat<input required maxLength={160} value={issueForm.letter_number} onChange={event=>setIssueForm(previous=>({...previous,letter_number:event.target.value}))}/><small className="hint">Saran format: 421.03/001/UPT.SMA.07/MRS/DISDIK/{new Date().getFullYear()}</small></label>
        <label>Tanggal terbit
          <div className="letter-issue-date-control">
            <input aria-label="Tanggal terbit (format Indonesia)" autoComplete="off" placeholder="26 November 2026 atau 26/11/2026" required value={issueForm.issue_date} onChange={event=>setIssueForm(previous=>({...previous,issue_date:event.target.value}))}/>
            <input aria-label="Pilih tanggal terbit lewat kalender" type="date" value={parseIssueDate(issueForm.issue_date)||''} onChange={event=>setIssueForm(previous=>({...previous,issue_date:formatIssueDate(event.target.value)}))}/>
          </div>
          <small className="hint">Format surat: tanggal angka, nama bulan Indonesia, dan tahun 4 digit.</small>
        </label>
        {signatories.length>0&&<label>Pilih pejabat penandatangan<select value={`${issueForm.signer_name}::${issueForm.signer_nip}`} onChange={event=>{const selected=signatories.find(item=>`${item.full_name}::${item.nip??''}`===event.target.value);if(selected)setIssueForm(previous=>({...previous,signer_name:selected.full_name,signer_position:selected.employment_status||previous.signer_position,signer_nip:selected.nip||''}))}}>{signatories.map(signer=><option key={`${signer.full_name}-${signer.nip}`} value={`${signer.full_name}::${signer.nip??''}`}>{signer.full_name} · {signer.employment_status||'Pejabat'}</option>)}</select></label>}
        <label>Nama penandatangan<input required value={issueForm.signer_name} onChange={event=>setIssueForm(previous=>({...previous,signer_name:event.target.value}))}/></label>
        <label>Jabatan penandatangan<input required value={issueForm.signer_position} onChange={event=>setIssueForm(previous=>({...previous,signer_position:event.target.value}))}/></label>
        <label>NIP penandatangan<input value={issueForm.signer_nip} onChange={event=>setIssueForm(previous=>({...previous,signer_nip:event.target.value}))}/></label>
        {!signatories.length&&<p className="hint">Daftar penandatangan belum tersedia; lengkapi data secara manual atau tambahkan data melalui Data Induk.</p>}
        <button className="primary" disabled={busy}>{busy?'Menerbitkan...':'Terbitkan Nomor Surat'}</button>
      </form>
    </Modal>}
    {modal?.type==='preview'&&previewRequest&&<Modal title="Pratinjau Surat" className="letter-preview-modal" close={()=>setModal(null)}>
      {previewDocument?<><FitLetterPreview paperSize={previewDocument.paperSize} marginsMm={previewDocument.marginsMm} watermark={previewDocument.isDraft?'KONSEP / BELUM BERNOMOR':''} html={makeLetterDocumentHtml(previewDocument.header,previewDocument.html)} className="letter-modal-fit-preview"/><div className="letter-preview-actions"><button type="button" className="primary" disabled={printing} onClick={handlePrintLetter}><Printer size={16}/>{printing?'Menyiapkan cetak...':'Cetak'}</button><button type="button" className="secondary" disabled={printing} onClick={()=>saveLetterPdf(previewRequest)}><Printer size={16}/>{printing?'Menyiapkan PDF...':'Simpan sebagai PDF'}</button></div></>:<p role="alert">Konten template surat tidak tersedia.</p>}
    </Modal>}
    {modal?.type==='notifications'&&<Modal title="Notifikasi" close={()=>setModal(null)}><div className="notification-list">{notifications.length?notifications.map(notification=>{
      const relatedRequest=requests.find(request=>request.id===notification.letter_request_id)
      return <button type="button" className={`notification-row${notification.is_read?' is-read':''}`} key={notification.id} onClick={()=>void markNotificationRead(notification)}><Bell size={17}/><span><b>{notification.title}</b><p>{notification.body}</p>{relatedRequest?.requester_id===session.user.id&&<ExpiryReminder request={relatedRequest} now={expiryClock}/>}<small>{new Date(notification.created_at).toLocaleString('id-ID')}</small></span></button>
    }):<p className="muted">Belum ada notifikasi.</p>}</div></Modal>}
  </div></div>
  {printTarget&&createPortal(<div id="letter-print-portal" ref={printPortalRef} data-paper-size={printTarget.paperSize}>
    <style>{`@page{size:${printTarget.paperSize==='F4'?'215mm 330mm':'210mm 297mm'};margin:0}`}</style>
    <div className={`letter-app letter-print-app${printTarget.paperSize==='F4'?' letter-print-app-f4':''}`}>
      {splitLetterHtmlAtPageBreaks(makeLetterDocumentHtml(printTarget.header,printTarget.html)).map((pageHtml,index)=><div
        className={`letter-paper letter-paper-preview letter-print-sheet${printTarget.paperSize==='F4'?' paper-f4':''}`}
        key={index}
        style={{
          width:printTarget.paperSize==='F4'?'215mm':'210mm',
          height:printTarget.paperSize==='F4'?'330mm':'297mm',
          minHeight:printTarget.paperSize==='F4'?'330mm':'297mm',
          maxHeight:printTarget.paperSize==='F4'?'330mm':'297mm',
          maxWidth:'none',margin:0,
          padding:`${printTarget.marginsMm.top}mm ${printTarget.marginsMm.right}mm ${printTarget.marginsMm.bottom}mm ${printTarget.marginsMm.left}mm`,
        }}
      >
        {printTarget.isDraft&&<span className="letter-watermark">KONSEP / BELUM BERNOMOR</span>}
        <div className="letter-document-render letter-paper-preview letter-print-content" dangerouslySetInnerHTML={{__html:pageHtml}}/>
      </div>)}
    </div>
  </div>,document.body)}</>
}
function DataPanel({title,subtitle,search,setSearch,action,actionLabel,children}: {
  title:string; subtitle:string; search:string; setSearch:(value:string)=>void;
  action?:()=>void; actionLabel?:string; children:ReactNode;
}){return <div className="panel"><div className="panel-head"><div><h3>{title}</h3><p>{subtitle}</p></div>{action&&<button className="primary" onClick={action}><Plus size={17}/>{actionLabel}</button>}</div><div className="toolbar"><div className="search-box"><Search size={17}/><input placeholder="Cari nomor, perihal, atau pemohon..." value={search} onChange={e=>setSearch(e.target.value)}/></div></div>{children}</div>}
function RequestTable({rows,onSubmit,onReview,onIssue,onPrint,onPreview,onEdit,ownerId,role,now,selection}: {
  rows:LetterRequest[];
  onSubmit:(id:string)=>void;
  onReview:(request:LetterRequest)=>void;
  onIssue:(request:LetterRequest)=>void;
  onPrint?:(request:LetterRequest)=>void;
  onPreview?:(request:LetterRequest)=>void;
  onEdit?:(request:LetterRequest)=>void;
  ownerId:string;
  role:LetterRole|null;
  now:number;
  selection?:{selectedIds:string[];onToggle:(id:string)=>void};
}){
 if(!rows.length)return <div className="table-empty"><Files size={25}/><b>Belum ada data pengajuan</b><span>Data akan muncul setelah pengguna membuat pengajuan surat.</span></div>
 return <div className="table-wrap"><table><thead><tr>{selection&&<th>Pilih</th>}<th>Pengajuan</th><th>Pemohon</th><th>Tanggal</th><th>Status</th><th>Aksi</th></tr></thead><tbody>{rows.map(request=>{
   const isOwner=request.requester_id===ownerId
   const principalApprovalComplete=!request.letter_templates?.requires_principal_approval
     ||Boolean(request.letter_approvals?.some(approval=>approval.approver_role==='kepala_sekolah'&&approval.decision==='approved'))
   const canReview=(['submitted','resubmitted','in_review'].includes(request.status)&&['kepala_tu','staf_tu','administrator'].includes(role??''))
     ||(role==='kepala_sekolah'&&request.status==='approved'&&request.letter_templates?.requires_principal_approval)
   const canIssue=request.status==='approved'&&request.letter_templates?.requires_number!==false&&principalApprovalComplete&&['kepala_tu','staf_tu','administrator'].includes(role??'')
      &&(!requestWantsPrincipalTte(request)||role!=='staf_tu')
   return <tr key={request.id}>{selection&&<td><input type="checkbox" checked={selection.selectedIds.includes(request.id)} onChange={()=>selection.onToggle(request.id)} aria-label={`Pilih ${request.request_code}`}/></td>}<td><b>{request.subject}</b><small>{request.request_code}</small>{requestWantsPrincipalTte(request)&&<span className="soft-tag tte-request-badge">Diminta TTE Kepsek</span>}</td><td>{request.requester_name}<small>{request.requester_position||'—'}</small></td><td>{new Date(request.created_at).toLocaleDateString('id-ID')}</td><td><span className={`status status-${request.status}`}>{statusLabels[request.status]}</span>{request.admin_note&&<small className="request-admin-note">{request.admin_note}</small>}{isOwner&&<ExpiryReminder request={request} now={now}/>}</td><td><div className="row-actions">
     {onPreview&&<button type="button" title="Lihat surat" aria-label="Lihat surat" onClick={()=>onPreview(request)}><Eye size={16}/></button>}
     {isOwner&&role!=='pemohon'&&['draft','revision'].includes(request.status)&&onEdit&&<button type="button" title="Edit draft" aria-label="Edit draft" onClick={()=>onEdit(request)}><Pencil size={16}/></button>}
     {isOwner&&role!=='pemohon'&&['draft','revision'].includes(request.status)&&<button type="button" title="Kirim pengajuan" aria-label="Kirim pengajuan" onClick={()=>onSubmit(request.id)}><Send size={16}/></button>}
     {canReview&&<button type="button" title="Review pengajuan" aria-label="Review pengajuan" onClick={()=>onReview(request)}><ClipboardCheck size={16}/></button>}
     {canIssue&&<button type="button" className="issue-action" onClick={()=>onIssue(request)}>Terbitkan nomor</button>}
     {isRequestExpiryEligible(request)&&onPrint&&<button type="button" title="Cetak surat" aria-label="Cetak surat" onClick={()=>onPrint(request)}><Printer size={16}/></button>}
   </div></td></tr>
 })}</tbody></table></div>
}
function PrincipalTteSlotManager({slots,selectedSlotIds,saving,onToggle,onSave}:{
  slots:PrincipalSignatureSlot[]
  selectedSlotIds:number[]
  saving:boolean
  onToggle:(slotId:number,checked:boolean)=>void
  onSave:()=>void
}){
  const selected=new Set(selectedSlotIds)
  let codeIndex=0
  return <section className="principal-tte-manager" aria-label="Pengaturan kode TTE Kepala Sekolah">
    <div className="principal-tte-manager-heading">
      <div><strong>Tempat TTD Kepala Sekolah</strong><small>Pilih slot yang disetujui. Kode diberikan berurutan hanya pada slot terpilih.</small></div>
      <button type="button" className="secondary" disabled={saving} onClick={onSave}>{saving?'Menyimpan...':'Simpan Pilihan Kode TTE'}</button>
    </div>
    {slots.length
      ?<div className="principal-tte-slot-list">{slots.map(slot=>{
        const checked=selected.has(slot.id)
        const code=checked?KEPSEK_TTE_CODES[codeIndex++]:null
        return <label className={`principal-tte-slot${checked?' is-selected':''}`} key={slot.id}>
          <input type="checkbox" checked={checked} onChange={event=>onToggle(slot.id,event.target.checked)}/>
          <span className="principal-tte-slot-content">
            <strong>Tempat TTD Kepala Sekolah #{slot.id}{code&&<span className="principal-tte-slot-code">{code}</span>}</strong>
            <small>Halaman {slot.page} · {slot.context}</small>
          </span>
        </label>
      })}</div>
      :<p className="principal-tte-no-slots">Tidak ditemukan tempat TTD Kepala Sekolah yang memuat nama Kepala Sekolah pada dokumen ini. Pastikan template berisi jabatan “Kepala Sekolah” dan nama penandatangan.</p>}
    {slots.length>KEPSEK_TTE_CODES.length&&<small className="principal-tte-limit">Maksimal {KEPSEK_TTE_CODES.length} slot dapat diberi kode TTE.</small>}
  </section>
}
function ExpiryReminder({request,now}:{request:LetterRequest;now:number}){
  const expiresAt=requestExpiryAt(request)
  if(expiresAt===null)return null
  const remaining=Math.max(0,expiresAt-now)
  const timeLabel=formatRemainingTime(remaining)
  const isDownloaded=Boolean(request.downloaded_at)
  const message=isDownloaded
    ?`Sudah diunduh · Terhapus otomatis dalam ${timeLabel}`
    :`Belum diunduh · Segera simpan PDF · Sisa waktu unduh: ${timeLabel}`
  return <small className={`request-expiry-reminder${isDownloaded?' is-downloaded':' is-pending'}`} title={`${message}. Pengajuan dihapus otomatis 48 jam setelah diterbitkan/disetujui final.`}>{message}</small>
}
function FitLetterPreview({paperSize,marginsMm:rawMargins,html,watermark,className=''}:{
  paperSize:PaperSize; marginsMm?:PageMarginsMm; html:string; watermark?:string; className?:string
}){
  const stageRef=useRef<HTMLDivElement>(null)
  const [stageSize,setStageSize]=useState({width:0,height:0})
  const [zoomState,setZoomState]=useState<{paperSize:PaperSize;value:number}>({paperSize,value:1})
  const zoom=zoomState.paperSize===paperSize?zoomState.value:1
  const pages=useMemo(()=>splitLetterHtmlAtPageBreaks(html),[html])
  useEffect(()=>{
    const stage=stageRef.current
    if(!stage)return
    const observer=new ResizeObserver(([entry])=>{
      if(entry)setStageSize({width:entry.contentRect.width,height:entry.contentRect.height})
    })
    observer.observe(stage)
    return()=>observer.disconnect()
  },[])
  const widthMm=paperSize==='F4'?215:210
  const heightMm=paperSize==='F4'?330:297
  const marginsMm=normalizePageMargins(rawMargins)
  const widthPx=widthMm*96/25.4
  const heightPx=heightMm*96/25.4
  const fitScale=stageSize.width>0
    ?Math.min((stageSize.width-24)/widthPx,pages.length===1&&stageSize.height>0?(stageSize.height-58)/heightPx:1)
    :1
  const scale=fitScale*zoom
  const percent=Math.round(scale*100)
  useLayoutEffect(()=>{
    const stage=stageRef.current
    if(!stage)return
    let cancelled=false
    const positionAfterLayout=()=>{
      if(cancelled)return
      requestAnimationFrame(()=>{
        if(!cancelled)positionPrincipalTteCodes(stage)
      })
    }
    const images=Array.from(stage.querySelectorAll('img'))
    images.forEach(image=>{
      image.addEventListener('load',positionAfterLayout)
      image.addEventListener('error',positionAfterLayout)
    })
    positionAfterLayout()
    void document.fonts.ready.then(positionAfterLayout)
    return()=>{
      cancelled=true
      images.forEach(image=>{
        image.removeEventListener('load',positionAfterLayout)
        image.removeEventListener('error',positionAfterLayout)
      })
    }
  },[html,scale])
  return <div className={`letter-preview-shell ${className}`}>
    <div className="letter-zoom-controls" role="group" aria-label="Kontrol zoom pratinjau surat">
      <button type="button" aria-label="Zoom out" title="Zoom out" disabled={zoom<=.5} onClick={()=>setZoomState(current=>({paperSize,value:Math.max(.5,Math.round(((current.paperSize===paperSize?current.value:1)-.1)*10)/10)}))}>-</button>
      <output aria-live="polite">{zoom===1?`Fit · ${percent}%`:`${percent}%`}</output>
      <button type="button" aria-label="Zoom in" title="Zoom in" disabled={zoom>=10} onClick={()=>setZoomState(current=>({paperSize,value:Math.min(10,Math.round(((current.paperSize===paperSize?current.value:1)+.1)*10)/10)}))}>+</button>
      <button type="button" className="letter-zoom-full" disabled={stageSize.width<=0} onClick={()=>setZoomState({paperSize,value:Math.min(10,Math.round((1/Math.max(fitScale,.01))*10)/10)})}>100%</button>
      <button type="button" className="letter-zoom-fit" onClick={()=>setZoomState({paperSize,value:1})}>Fit / Reset</button>
    </div>
    <div ref={stageRef} className={`letter-fit-preview${pages.length>1?' is-multipage':''}`}>
      {pages.map((pageHtml,index)=><div className="letter-fit-page" key={index}>
        {pages.length>1&&<div className="letter-page-label">Halaman {index+1}</div>}
        <div className="letter-fit-frame" style={{width:widthPx*scale,height:heightPx*scale}}>
          <div className={`letter-paper letter-paper-preview letter-fit-sheet${paperSize==='F4'?' paper-f4':''}`} style={{width:widthPx,height:heightPx,minHeight:heightPx,maxWidth:'none',margin:0,padding:`${marginsMm.top}mm ${marginsMm.right}mm ${marginsMm.bottom}mm ${marginsMm.left}mm`,transform:`scale(${scale})`}}>
            {watermark&&<span className="letter-watermark">{watermark}</span>}
            <div className="letter-document-render letter-paper-preview" dangerouslySetInnerHTML={{__html:pageHtml}}/>
          </div>
        </div>
      </div>)}
    </div>
  </div>
}

function Modal({title,close,children,className=''}: {title:string;close:()=>void;children:ReactNode;className?:string}){return <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&close()}><div className={`modal-card ${className}`}><div className="modal-head"><h3>{title}</h3><button className="icon-btn" aria-label="Tutup" onClick={close}><X size={18}/></button></div>{children}</div></div>}
