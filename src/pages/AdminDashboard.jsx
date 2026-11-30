import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../contexts/AuthContext'
import { Calendar, dateFnsLocalizer } from 'react-big-calendar'
import { format, parse, startOfWeek, getDay } from 'date-fns'
import { enUS } from 'date-fns/locale'
import 'react-big-calendar/lib/css/react-big-calendar.css'

const localizer = dateFnsLocalizer({ format, parse, startOfWeek, getDay, locales: { 'en-US': enUS } })

// All event times are entered and stored as PST. Supabase appends +00, so we
// strip it and parse without a TZ suffix to keep the browser in local (PST) time.
function parseNaiveDate(ts) {
  if (!ts) return null
  return new Date(ts.slice(0, 16).replace(' ', 'T'))
}

const MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY

const CATEGORIES = [
  { value: 'food-pantry',       label: 'Food Pantry' },
  { value: 'food-distribution', label: 'Food Distribution' },
  { value: 'meal',              label: 'Meal' },
]

const NEIGHBORHOODS = ['Alpine','El Cajon','Jamul','La Mesa','Lakeside','Lemon Grove','Rancho San Diego','Santee','Spring Valley','Other']

const EMPTY_FORM = {
  title: '', description: '', address: '', city: 'El Cajon', zip: '',
  event_date: '', start_time_only: '', end_time_only: '',
  category: 'food-pantry', tags: '', image_url: '',
  is_active: true, status: 'published', neighborhood: '', location_name: '',
  is_recurring: false, organizer_phone: '',
}

function newOccurrence() {
  return { _key: crypto.randomUUID(), id: null, start_time: '', end_time: '' }
}

export default function AdminDashboard() {
  const { user, profile, memberships, isAppAdmin, signOut } = useAuth()
  const primaryOrgId = memberships[0]?.organization_id

  // ── User profile state ─────────────────────────────────────
  const [profileForm, setProfileForm]     = useState({ full_name: '' })
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileSuccess, setProfileSuccess] = useState(false)
  const [profileError, setProfileError]   = useState('')
  const [showProfile, setShowProfile]     = useState(true)
  const pf = (key, val) => setProfileForm(prev => ({ ...prev, [key]: val }))

  // ── Org profile state ──────────────────────────────────────
  const [orgData, setOrgData]         = useState(null)
  const [orgForm, setOrgForm]         = useState({ name: '', website: '', phone: '', email: '', logo_url: '' })
  const [logoFile, setLogoFile]       = useState(null)
  const [logoPreview, setLogoPreview] = useState('')
  const [showOrg, setShowOrg]         = useState(true)
  const [orgSaving, setOrgSaving]     = useState(false)
  const [orgSuccess, setOrgSuccess]   = useState(false)
  const [orgError, setOrgError]       = useState('')

  // ── Post form state ────────────────────────────────────────
  const [posts, setPosts]             = useState([])
  const [loadingPosts, setLoading]    = useState(true)
  const [form, setForm]               = useState(EMPTY_FORM)
  const [occurrences, setOccurrences] = useState([newOccurrence()])
  const [imageMode, setImageMode]     = useState('url')
  const [imageFile, setImageFile]     = useState(null)
  const [imagePreview, setImagePreview] = useState('')
  const [editing, setEditing]         = useState(null)
  const [formError, setFormError]     = useState('')
  const [saving, setSaving]           = useState(false)
  const [showForm, setShowForm]       = useState(true)
  const [createProgress, setCreateProgress] = useState(null) // null | { current, total, label }

  // ── Recurrence pattern state ───────────────────────────────
  const [recurPattern, setRecurPattern] = useState({
    frequency: 'weekly',        // 'daily' | 'weekly' | 'biweekly' | 'monthly'
    days: [],                   // days of week: 0=Sun,1=Mon,...,6=Sat
    startDate: '',              // YYYY-MM-DD
    endDate: '',                // YYYY-MM-DD
    eventStartTime: '',         // HH:MM
    eventEndTime: '',           // HH:MM
    monthlyMode: 'date',        // 'date' = same day-of-month | 'weekday' = Nth weekday pattern
    weekdayRules: [             // active when monthlyMode === 'weekday'
      { occurrence: 1, weekday: 3 }, // default: 1st Wednesday
    ],
  })

  const geocoderRef = useRef(null)
  const f   = (key, val) => setForm(prev => ({ ...prev, [key]: val }))
  const of  = (key, val) => setOrgForm(prev => ({ ...prev, [key]: val }))
  const rpf = (key, val) => setRecurPattern(prev => ({ ...prev, [key]: val }))

  // ── Pinned announcement state (app admins only) ────────────
  const [pinnedPost, setPinnedPost]               = useState(null)
  const [pinnedForm, setPinnedForm]               = useState({
    title: '',
    description: '',
    event_details: '',
    posted_date: new Date().toISOString().split('T')[0],
    links: [],
  })
  const [showPinnedSection, setShowPinnedSection] = useState(true)
  const [pinnedSaving, setPinnedSaving]           = useState(false)
  const [pinnedRemoving, setPinnedRemoving]       = useState(false)
  const [pinnedError, setPinnedError]             = useState('')
  const [pinnedSuccess, setPinnedSuccess]         = useState(false)
  const ppf = (key, val) => setPinnedForm(prev => ({ ...prev, [key]: val }))

  // ── Volunteer opportunity state (app admins only) ──────────
  const [volOpp, setVolOpp]                   = useState(null)
  const [volForm, setVolForm]                 = useState({
    title: '',
    description: '',
    event_details: '',
    posted_date: new Date().toISOString().split('T')[0],
    links: [],
  })
  const [showVolSection, setShowVolSection]   = useState(true)
  const [volSaving, setVolSaving]             = useState(false)
  const [volRemoving, setVolRemoving]         = useState(false)
  const [volError, setVolError]               = useState('')
  const [volSuccess, setVolSuccess]           = useState(false)
  const vpf = (key, val) => setVolForm(prev => ({ ...prev, [key]: val }))

  // ── Series / recurring-edit state ────────────────────────────
  // null = no modal open; { mode: 'edit'|'delete', post } = choice pending
  const [seriesModal,    setSeriesModal]    = useState(null)
  // 'single' = edit/update just this row; 'series' = apply to all future in series
  const [editingScope,   setEditingScope]   = useState('single')

  useEffect(() => { loadPosts(); loadMapsApi(); loadPinnedPost(); loadVolunteerOpp() }, [])
  useEffect(() => { if (primaryOrgId) loadOrgData(primaryOrgId) }, [primaryOrgId])
  useEffect(() => { if (profile) setProfileForm({ full_name: profile.full_name ?? '' }) }, [profile])

  // ── User profile ──────────────────────────────────────────
  async function saveProfile(e) {
    e.preventDefault()
    setProfileError('')
    setProfileSuccess(false)
    setProfileSaving(true)
    const { error } = await supabase.from('profiles')
      .update({ full_name: profileForm.full_name.trim() })
      .eq('id', user.id)
    setProfileSaving(false)
    if (error) setProfileError(error.message)
    else setProfileSuccess(true)
  }

  // ── Org ───────────────────────────────────────────────────
  async function loadOrgData(orgId) {
    const { data } = await supabase.from('organizations').select('*').eq('id', orgId).single()
    if (data) {
      setOrgData(data)
      setOrgForm({ name: data.name ?? '', website: data.website ?? '', phone: data.phone ?? '', email: data.email ?? '', logo_url: data.logo_url ?? '' })
      if (data.logo_url) setLogoPreview(data.logo_url)
    }
  }

  async function saveOrg(e) {
    e.preventDefault()
    setOrgError('')
    setOrgSuccess(false)
    setOrgSaving(true)

    let logo_url = orgForm.logo_url
    if (logoFile) {
      const ext  = logoFile.name.split('.').pop()
      const path = `${primaryOrgId}/logo.${ext}`
      const { error: upErr } = await supabase.storage.from('post-images').upload(path, logoFile, { upsert: true })
      if (upErr) { setOrgError('Logo upload failed: ' + upErr.message); setOrgSaving(false); return }
      const { data: { publicUrl } } = supabase.storage.from('post-images').getPublicUrl(path)
      logo_url = publicUrl
      setLogoPreview(publicUrl)
    }

    const updates = { name: orgForm.name, website: orgForm.website, phone: orgForm.phone, email: orgForm.email, logo_url }
    const { error: err, count } = await supabase.from('organizations')
      .update(updates, { count: 'exact' })
      .eq('id', primaryOrgId)

    setOrgSaving(false)
    if (err) {
      setOrgError(err.message)
    } else if (count === 0) {
      setOrgError('Save failed — the database policy needs updating. Run the SQL snippet below in your Supabase SQL Editor.')
    } else {
      setOrgForm(f => ({ ...f, logo_url }))
      setOrgData(prev => ({ ...prev, ...updates }))
      setOrgSuccess(true)
    }
  }

  // ── Posts ─────────────────────────────────────────────────
  async function loadPosts() {
    setLoading(true)
    let q = supabase.from('posts').select('*, organizations(id, name)').order('created_at', { ascending: false })
    if (!isAppAdmin) {
      const ids = memberships.map(m => m.organization_id)
      if (ids.length === 0) { setPosts([]); setLoading(false); return }
      q = q.in('organization_id', ids)
    }
    const { data } = await q
    setPosts(data ?? [])
    setLoading(false)
  }

  // ── Pinned announcement ────────────────────────────────────
  function normalizeLinksFromRow(row) {
    if (Array.isArray(row?.links) && row.links.length > 0) {
      return row.links.map(l => ({ label: l?.label ?? '', url: l?.url ?? '' }))
    }
    const legacy = []
    if (row?.link_url)   legacy.push({ label: row.link_label ?? '', url: row.link_url })
    if (row?.link_url_2) legacy.push({ label: row.link_label_2 ?? '', url: row.link_url_2 })
    return legacy
  }

  function cleanLinksForSave(links) {
    return (links || [])
      .map(l => ({ label: (l.label || '').trim(), url: (l.url || '').trim() }))
      .filter(l => l.url.length > 0)
  }

  async function loadPinnedPost() {
    // Admin RLS (FOR ALL) lets authenticated admins see all rows including inactive ones.
    // Get the single most-recent pinned post so the form pre-fills correctly.
    const { data } = await supabase
      .from('pinned_posts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    setPinnedPost(data ?? null)
    if (data) {
      setPinnedForm({
        title:         data.title,
        description:   data.description ?? '',
        event_details: data.event_details ?? '',
        posted_date:   data.posted_date,
        links:         normalizeLinksFromRow(data),
      })
    }
  }

  async function handlePinnedSave(e) {
    e.preventDefault()
    if (!pinnedForm.title.trim()) { setPinnedError('Title is required.'); return }
    setPinnedSaving(true)
    setPinnedError('')
    const cleanedLinks = cleanLinksForSave(pinnedForm.links)
    const payload = {
      title:         pinnedForm.title.trim(),
      description:   pinnedForm.description.trim() || null,
      event_details: pinnedForm.event_details.trim() || null,
      posted_date:   pinnedForm.posted_date,
      link_url:      cleanedLinks[0]?.url || null,
      links:         cleanedLinks,
      is_active:     true,
    }
    const { error } = pinnedPost
      ? await supabase.from('pinned_posts').update(payload).eq('id', pinnedPost.id)
      : await supabase.from('pinned_posts').insert(payload)
    setPinnedSaving(false)
    if (error) { setPinnedError(error.message); return }
    setPinnedSuccess(true)
    setTimeout(() => setPinnedSuccess(false), 3000)
    loadPinnedPost()
  }

  async function handlePinnedRemove() {
    if (!pinnedPost) return
    if (!confirm('Remove the pinned announcement from the public feed?\n\nIt will be deactivated but not deleted — you can republish it by saving again.')) return
    setPinnedRemoving(true)
    await supabase.from('pinned_posts').update({ is_active: false }).eq('id', pinnedPost.id)
    setPinnedRemoving(false)
    // Clear form so it reads as "no active post"
    setPinnedPost(prev => prev ? { ...prev, is_active: false } : null)
    setPinnedSuccess(false)
  }

  async function loadVolunteerOpp() {
    const { data } = await supabase
      .from('volunteer_opportunities')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    setVolOpp(data ?? null)
    if (data) {
      setVolForm({
        title:         data.title,
        description:   data.description ?? '',
        event_details: data.event_details ?? '',
        posted_date:   data.posted_date,
        links:         normalizeLinksFromRow(data),
      })
    }
  }

  async function handleVolSave(e) {
    e.preventDefault()
    if (!volForm.title.trim()) { setVolError('Title is required.'); return }
    setVolSaving(true)
    setVolError('')
    const cleanedLinks = cleanLinksForSave(volForm.links)
    const payload = {
      title:         volForm.title.trim(),
      description:   volForm.description.trim() || null,
      event_details: volForm.event_details.trim() || null,
      posted_date:   volForm.posted_date,
      links:         cleanedLinks,
      is_active:     true,
    }
    const { error } = volOpp
      ? await supabase.from('volunteer_opportunities').update(payload).eq('id', volOpp.id)
      : await supabase.from('volunteer_opportunities').insert(payload)
    setVolSaving(false)
    if (error) { setVolError(error.message); return }
    setVolSuccess(true)
    setTimeout(() => setVolSuccess(false), 3000)
    loadVolunteerOpp()
  }

  async function handleVolRemove() {
    if (!volOpp) return
    if (!confirm('Remove the volunteer opportunity from the public feed?\n\nIt will be deactivated but not deleted — you can republish it by saving again.')) return
    setVolRemoving(true)
    await supabase.from('volunteer_opportunities').update({ is_active: false }).eq('id', volOpp.id)
    setVolRemoving(false)
    setVolOpp(prev => prev ? { ...prev, is_active: false } : null)
    setVolSuccess(false)
  }

  function loadMapsApi() {
    if (window.google?.maps) { initMap(); return }
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${MAPS_KEY}&callback=__initAdminMap`
    s.async = true
    window.__initAdminMap = initMap
    document.head.appendChild(s)
  }

  function initMap() {
    geocoderRef.current = new window.google.maps.Geocoder()
  }

  async function geocode(address) {
    if (!geocoderRef.current || !address) return null
    return new Promise(resolve => {
      geocoderRef.current.geocode({ address: `${address}, San Diego, CA` }, (results, status) => {
        resolve(status === 'OK' && results[0]
          ? { latitude: results[0].geometry.location.lat(), longitude: results[0].geometry.location.lng() }
          : null)
      })
    })
  }

  // ── Occurrences ───────────────────────────────────────────
  function addOccurrence() {
    setOccurrences(prev => [...prev, newOccurrence()])
  }
  function removeOccurrence(key) {
    setOccurrences(prev => prev.length > 1 ? prev.filter(o => o._key !== key) : prev)
  }
  function updateOccurrence(key, field, value) {
    setOccurrences(prev => prev.map(o => o._key === key ? { ...o, [field]: value } : o))
  }

  // ── Nth-weekday-of-month helper ───────────────────────────
  // Mirrors the same algorithm in scripts/syncFeedingSanDiego.js.
  // All Date constructors are local-time only — no UTC conversion.
  // n = 1..4 (1st–4th) or -1 (last). Returns null when the Nth
  // occurrence doesn't exist in that month (e.g. 5th Thursday).
  function nthWeekdayOfMonth(year, month, weekday, n) {
    if (n === -1) {
      const last = new Date(year, month + 1, 0) // last calendar day of month
      const back = (last.getDay() - weekday + 7) % 7
      return new Date(year, month + 1, -back)   // walks back to target weekday
    }
    const first  = new Date(year, month, 1)
    const offset = (weekday - first.getDay() + 7) % 7
    const d      = new Date(year, month, 1 + offset + (n - 1) * 7)
    return d.getMonth() === month ? d : null    // guard: 5th occurrence may not exist
  }

  function generateFromPattern() {
    const { frequency, days, startDate, endDate, eventStartTime, eventEndTime,
            monthlyMode, weekdayRules } = recurPattern
    if (!startDate || !endDate) return
    if ((frequency === 'weekly' || frequency === 'biweekly') && days.length === 0) return
    if (frequency === 'monthly' && monthlyMode === 'weekday' && weekdayRules.length === 0) return

    // ── Weekday-of-month mode: month-spanning loop ────────────
    // Bypasses the daily walk — generates dates directly from each
    // month's Nth-weekday calculation, then merges and sorts all rules.
    if (frequency === 'monthly' && monthlyMode === 'weekday') {
      // Use midnight local time so comparisons are day-accurate without
      // risk of a DST hour pushing the date into the previous day.
      const origin     = new Date(startDate + 'T00:00:00')
      const endBound   = new Date(endDate   + 'T23:59:59')
      const startYear  = origin.getFullYear()
      const startMonth = origin.getMonth()
      const endYear    = endBound.getFullYear()
      const endMonth   = endBound.getMonth()
      const totalMonths = (endYear - startYear) * 12 + (endMonth - startMonth)
      const dates = []

      for (let i = 0; i <= totalMonths; i++) {
        const probeYear  = startYear + Math.floor((startMonth + i) / 12)
        const probeMonth = (startMonth + i) % 12
        for (const rule of weekdayRules) {
          const d = nthWeekdayOfMonth(probeYear, probeMonth, rule.weekday, rule.occurrence)
          if (!d) continue                      // ordinal doesn't exist this month
          if (d < origin || d > endBound) continue
          const y  = d.getFullYear()
          const mo = String(d.getMonth() + 1).padStart(2, '0')
          const dd = String(d.getDate()).padStart(2, '0')
          const ds = `${y}-${mo}-${dd}`
          dates.push({
            _key:       crypto.randomUUID(),
            id:         null,
            start_time: eventStartTime ? `${ds}T${eventStartTime}` : '',
            end_time:   eventEndTime   ? `${ds}T${eventEndTime}`   : '',
          })
        }
      }

      // Sort chronologically then deduplicate (two rules could land on the same date).
      dates.sort((a, b) => a.start_time.localeCompare(b.start_time))
      const seen   = new Set()
      const unique = dates.filter(o => {
        const key = o.start_time || o._key
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      if (unique.length > 0) setOccurrences(unique)
      return
    }

    // ── Existing daily-walk logic (daily / weekly / biweekly / monthly-date) ──
    const results = []
    const origin = new Date(startDate + 'T12:00:00')
    const end    = new Date(endDate   + 'T12:00:00')
    const cur    = new Date(origin)

    while (cur <= end && results.length < 366) {
      const dow      = cur.getDay()
      const diffDays = Math.round((cur - origin) / 86400000)
      const weekIdx  = Math.floor(diffDays / 7)

      const include =
        frequency === 'daily'     ? true :
        frequency === 'weekly'    ? days.includes(dow) :
        frequency === 'biweekly'  ? (days.includes(dow) && weekIdx % 2 === 0) :
        frequency === 'monthly'   ? (cur.getDate() === origin.getDate()) :
        false

      if (include) {
        const y = cur.getFullYear()
        const m = String(cur.getMonth() + 1).padStart(2, '0')
        const d = String(cur.getDate()).padStart(2, '0')
        const ds = `${y}-${m}-${d}`
        results.push({
          _key:       crypto.randomUUID(),
          id:         null,
          start_time: eventStartTime ? `${ds}T${eventStartTime}` : '',
          end_time:   eventEndTime   ? `${ds}T${eventEndTime}`   : '',
        })
      }
      cur.setDate(cur.getDate() + 1)
    }
    if (results.length > 0) setOccurrences(results)
  }

  async function startEdit(post) {
    setEditing(post.id)
    setForm({
      title:           post.title         ?? '',
      description:     post.description   ?? '',
      address:         post.address       ?? '',
      city:            post.city          ?? 'El Cajon',
      zip:             post.zip           ?? '',
      event_date:      post.start_time    ? post.start_time.slice(0, 10)    : '',
      start_time_only: post.start_time    ? post.start_time.slice(11, 16)   : '',
      end_time_only:   post.end_time      ? post.end_time.slice(11, 16)     : '',
      category:        post.category      ?? 'food-pantry',
      tags:          (post.tags ?? []).join(', '),
      image_url:     post.image_url     ?? '',
      is_active:     post.is_active     ?? true,
      status:        post.status        ?? 'published',
      neighborhood:  post.neighborhood  ?? '',
      location_name: post.location_name ?? '',
      is_recurring:  post.is_recurring  ?? false,
      organizer_phone: post.organizer_phone ?? '',
    })
    if (post.image_url) setImagePreview(post.image_url)
    setImageMode('url')

    // Individual-occurrence model: each post row has its own start_time.
    // Pre-fill the occurrences editor with this post's current date.
    setOccurrences([{
      _key:       crypto.randomUUID(),
      id:         null,
      start_time: post.start_time ? post.start_time.slice(0, 16) : '',
      end_time:   post.end_time   ? post.end_time.slice(0, 16)   : '',
    }])

    setShowForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function cancelEdit() {
    setEditing(null)
    setEditingScope('single')
    setSeriesModal(null)
    setForm(EMPTY_FORM)
    setOccurrences([newOccurrence()])
    setFormError('')
    setImageFile(null)
    setImagePreview('')
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setFormError('')
    if (!form.title.trim())       return setFormError('Title is required.')
    if (!form.description.trim()) return setFormError('Description is required.')
    if (!primaryOrgId && !isAppAdmin) return setFormError('No organization found for your account.')
    if (!form.address.trim())     return setFormError('Street address is required.')
    if (!form.is_recurring && (!form.event_date || !form.start_time_only))
      return setFormError('Event date and start time are required.')
    if (form.is_recurring && occurrences.filter(o => o.start_time).length === 0)
      return setFormError('Add at least one date for the recurring event.')

    setSaving(true)

    // ── Image upload (shared by all paths) ──────────────────────
    let image_url = form.image_url.trim()
    if (imageMode === 'file' && imageFile) {
      const ext  = imageFile.name.split('.').pop()
      const path = `${primaryOrgId}/${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('post-images').upload(path, imageFile, { upsert: false })
      if (upErr) { setFormError('Image upload failed: ' + upErr.message); setSaving(false); return }
      const { data: { publicUrl } } = supabase.storage.from('post-images').getPublicUrl(path)
      image_url = publicUrl
    }

    const coords = form.address ? await geocode(form.address) : null

    // ── Base payload shared across all occurrences ───────────────
    const basePayload = {
      organization_id: primaryOrgId,
      title:           form.title.trim(),
      description:     form.description.trim(),
      address:         form.address.trim(),
      city:            form.city.trim(),
      zip:             form.zip.trim(),
      neighborhood:    form.neighborhood,
      location_name:   form.location_name.trim(),
      category:        form.category,
      tags:            form.tags.split(',').map(t => t.trim()).filter(Boolean),
      image_url,
      is_active:       form.is_active,
      status:          form.status,
      is_recurring:    form.is_recurring,
      recurrence_rule: null,
      organizer_phone: form.organizer_phone.trim() || null,
      ...(coords ?? {}),
    }

    // ── EDIT path — series-aware ────────────────────────────────
    if (editing) {
      let err

      if (editingScope === 'series') {
        // Update all FUTURE posts in the series (title, description, address, etc.).
        // Each post keeps its own individual start_time/end_time — dates are NOT changed.
        const editingPost = posts.find(p => p.id === editing)
        const todayISO    = new Date().toISOString()
        ;({ error: err } = await supabase
          .from('posts')
          .update(basePayload)
          .eq('series_id', editingPost?.series_id ?? editing)
          .gte('start_time', todayISO)
        )
      } else {
        // Update just this one post, including its specific date.
        const singlePayload = {
          ...basePayload,
          start_time: form.is_recurring
            ? (occurrences.find(o => o.start_time)?.start_time || null)
            : (form.event_date && form.start_time_only ? `${form.event_date}T${form.start_time_only}` : null),
          end_time: form.is_recurring
            ? (occurrences.find(o => o.start_time)?.end_time || null)
            : (form.event_date && form.end_time_only ? `${form.event_date}T${form.end_time_only}` : null),
        }
        ;({ error: err } = await supabase.from('posts').update(singlePayload).eq('id', editing))
      }

      if (err) { setFormError(err.message); setSaving(false); return }

      setSaving(false)
      cancelEdit()
      loadPosts()
      return
    }

    // ── CREATE: non-recurring — single post insert ────────────────
    if (!form.is_recurring) {
      const payload = {
        ...basePayload,
        is_recurring: false,
        start_time: form.event_date && form.start_time_only ? `${form.event_date}T${form.start_time_only}` : null,
        end_time:   form.event_date && form.end_time_only   ? `${form.event_date}T${form.end_time_only}`   : null,
      }
      const { error: err } = await supabase.from('posts').insert(payload)
      if (err) { setFormError(err.message); setSaving(false); return }
      setSaving(false)
      cancelEdit()
      loadPosts()
      return
    }

    // ── CREATE: recurring — one post row per occurrence, all sharing a series_id ──
    // Generate one UUID for the whole batch so occurrences can be edited/deleted together.
    const batchSeriesId = crypto.randomUUID()
    const validOccs = occurrences.filter(o => o.start_time)
    const total     = validOccs.length
    const errors    = []

    for (let i = 0; i < validOccs.length; i++) {
      const occ = validOccs[i]
      const dateLabel = new Date(occ.start_time).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      const timeLabel = new Date(occ.start_time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
      setCreateProgress({ current: i + 1, total, label: `${dateLabel} @ ${timeLabel}` })

      const { error: occErr } = await supabase.from('posts').insert({
        ...basePayload,
        series_id:  batchSeriesId,
        start_time: occ.start_time,
        end_time:   occ.end_time || null,
      })
      if (occErr) errors.push(`Occurrence ${i + 1}: ${occErr.message}`)
    }

    setCreateProgress(null)
    setSaving(false)

    if (errors.length > 0) {
      setFormError(`${errors.length} of ${total} occurrence(s) failed: ${errors[0]}`)
      return
    }

    cancelEdit()
    loadPosts()
  }

  async function deletePost(id) {
    if (!confirm('Delete this post? This cannot be undone.')) return
    await supabase.from('posts').delete().eq('id', id)
    setPosts(p => p.filter(post => post.id !== id))
  }

  async function toggleActive(post) {
    await supabase.from('posts').update({ is_active: !post.is_active }).eq('id', post.id)
    setPosts(p => p.map(x => x.id === post.id ? { ...x, is_active: !post.is_active } : x))
  }

  // ── Series-aware Edit / Delete interceptors ──────────────────────
  function requestEdit(post) {
    if (post.series_id) { setSeriesModal({ mode: 'edit', post }); return }
    startEdit(post)
  }

  function requestDelete(post) {
    if (post.series_id) { setSeriesModal({ mode: 'delete', post }); return }
    deletePost(post.id)
  }

  function confirmSeriesEdit(scope) {
    const { post } = seriesModal
    setSeriesModal(null)
    setEditingScope(scope)   // 'single' or 'series'
    startEdit(post)
  }

  async function confirmSeriesDelete(scope) {
    const { post } = seriesModal
    setSeriesModal(null)
    if (scope === 'single') {
      if (!confirm('Delete this event? This cannot be undone.')) return
      await supabase.from('posts').delete().eq('id', post.id)
    } else {
      if (!confirm(`Delete ALL future events in "${post.title}"?\n\nThis cannot be undone.`)) return
      const todayISO = new Date().toISOString()
      await supabase.from('posts').delete()
        .eq('series_id', post.series_id)
        .gte('start_time', todayISO)
    }
    loadPosts()
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-bg-dark)' }}>

      {/* ── Header ────────────────────────────────────────── */}
      <header style={{
        background: 'linear-gradient(135deg, hsl(28,95%,55%) 0%, hsl(340,82%,52%) 100%)',
        padding: '1.25rem 2rem',
        boxShadow: '0 2px 16px rgba(0,0,0,0.15)',
      }}>
        <div style={{ maxWidth: 1000, margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h1 style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 800, fontSize: '1.5rem', color: 'white' }}>Profile & Organization Admin Dashboard</h1>
            <p style={{ color: 'rgba(255,255,255,0.8)', fontSize: '0.82rem', marginTop: 2 }}>
              {user?.email}{isAppAdmin && <span style={{ marginLeft: 8, background: 'rgba(255,255,255,0.25)', borderRadius: 5, padding: '1px 7px', fontSize: '0.7rem', fontWeight: 700 }}>APP ADMIN</span>}
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <a href="/" style={hdrBtn}>Public Feed</a>
            <button onClick={signOut} style={{ ...hdrBtn, border: 'none', cursor: 'pointer' }}>Sign out</button>
          </div>
        </div>
      </header>

      <div style={{ maxWidth: 1000, margin: '0 auto', padding: '2rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>

        {/* ── Section 1: My Profile ─────────────────────────── */}
        <section style={sectionCard}>
          <SectionHeader title="My Profile" icon="👤" open={showProfile} onToggle={() => setShowProfile(v => !v)} />
          {showProfile && (
            <form onSubmit={saveProfile} style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                <div>
                  <label style={labelSt}>Full name</label>
                  <input className="form-input" value={profileForm.full_name} onChange={e => pf('full_name', e.target.value)} placeholder="Your name" />
                </div>
                <div>
                  <label style={labelSt}>Email <span style={{ fontSize: '0.75rem', fontWeight: 400, color: 'var(--color-text-muted)' }}>(read-only)</span></label>
                  <input className="form-input" value={user?.email ?? ''} readOnly style={{ opacity: 0.6, cursor: 'not-allowed' }} />
                </div>
              </div>
              {profileError   && <p style={{ color: 'var(--color-error)',   fontSize: '0.85rem' }}>{profileError}</p>}
              {profileSuccess && <p style={{ color: 'var(--color-success)', fontSize: '0.85rem', fontWeight: 600 }}>✓ Profile saved.</p>}
              <div>
                <button type="submit" disabled={profileSaving} style={submitBtn}>
                  {profileSaving ? 'Saving…' : 'Save Profile'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* ── Section 2: Organization ───────────────────────── */}
        <section style={sectionCard}>
          <SectionHeader title="Organization" icon="🏢" open={showOrg} onToggle={() => setShowOrg(v => !v)} />
          {showOrg && (
            <form onSubmit={saveOrg} style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
                  <div style={{
                    width: 80, height: 80, borderRadius: 12,
                    background: logoPreview ? 'transparent' : 'var(--color-bg-light)',
                    border: '2px dashed var(--color-border)',
                    overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    {logoPreview
                      ? <img src={logoPreview} alt="Logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : <span style={{ fontSize: '1.75rem' }}>🏢</span>
                    }
                  </div>
                  <label style={{ fontSize: '0.75rem', color: 'var(--color-primary)', fontWeight: 600, cursor: 'pointer' }}>
                    Upload logo
                    <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => {
                      const file = e.target.files[0]
                      if (file) { setLogoFile(file); setLogoPreview(URL.createObjectURL(file)) }
                    }} />
                  </label>
                </div>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <label style={labelSt}>Organization name <span style={{ color: 'var(--color-error)' }}>*</span></label>
                  <input className="form-input" required value={orgForm.name} onChange={e => of('name', e.target.value)} placeholder="e.g. El Cajon Food Pantry" />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                <div>
                  <label style={labelSt}>Email</label>
                  <input className="form-input" type="email" value={orgForm.email} onChange={e => of('email', e.target.value)} placeholder="contact@org.org" />
                </div>
                <div>
                  <label style={labelSt}>Phone</label>
                  <input className="form-input" type="tel" value={orgForm.phone} onChange={e => of('phone', e.target.value)} placeholder="(619) 555-0100" />
                </div>
                <div>
                  <label style={labelSt}>Website</label>
                  <input className="form-input" type="url" value={orgForm.website} onChange={e => of('website', e.target.value)} placeholder="https://..." />
                </div>
              </div>

              {orgError   && <p style={{ color: 'var(--color-error)',   fontSize: '0.85rem' }}>{orgError}</p>}
              {orgSuccess && <p style={{ color: 'var(--color-success)', fontSize: '0.85rem', fontWeight: 600 }}>✓ Saved successfully.</p>}

              <div>
                <button type="submit" disabled={orgSaving} style={submitBtn}>
                  {orgSaving ? 'Saving…' : 'Save Organization'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* ── Section 3: New / Edit Post ─────────────────────── */}
        <section style={sectionCard}>
          <SectionHeader
            title={editingScope === 'series' && editing ? 'Edit Series' : editing ? 'Edit Post' : 'New Resource Post'}
            icon={editingScope === 'series' && editing ? '🔁' : editing ? '✏️' : '＋'}
            open={showForm}
            onToggle={() => setShowForm(v => !v)}
          />

          {showForm && (
            <form onSubmit={handleSubmit} style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

              {/* Series-edit mode banner */}
              {editingScope === 'series' && editing && (
                <div style={{
                  display: 'flex', alignItems: 'center', gap: '0.625rem',
                  padding: '0.75rem 1rem',
                  background: 'hsla(28,95%,55%,0.07)',
                  border: '1px solid hsla(28,95%,55%,0.3)',
                  borderRadius: 10,
                  fontSize: '0.85rem', fontWeight: 600, color: 'var(--color-primary)',
                }}>
                  <span style={{ fontSize: '1rem' }}>🔁</span>
                  <span>Editing <strong>all future events</strong> in this series — each event’s individual date &amp; time will not change.</span>
                </div>
              )}

              {/* Category */}
              <div>
                <label style={labelSt}>Category</label>
                <select className="form-input" value={form.category} onChange={e => f('category', e.target.value)}>
                  {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </div>

              <Divider label="Details" />

              <div>
                <label style={labelSt}>Title <span style={{ color: 'var(--color-error)' }}>*</span></label>
                <input className="form-input" required value={form.title} onChange={e => f('title', e.target.value)} placeholder="e.g. Weekly produce distribution — El Cajon" />
              </div>

              <div>
                <label style={labelSt}>Description <span style={{ color: 'var(--color-error)' }}>*</span></label>
                <textarea className="form-input" rows={4} required value={form.description} onChange={e => f('description', e.target.value)} placeholder="What's available, pickup instructions, requirements…" style={{ resize: 'vertical' }} />
              </div>

              <div>
                <label style={labelSt}>Organizer Phone Number</label>
                <input className="form-input" type="tel" value={form.organizer_phone} onChange={e => f('organizer_phone', e.target.value)} placeholder="e.g. (619) 555-0123" />
              </div>

              <Divider label="Location" />

              <div>
                <label style={labelSt}>Location name</label>
                <input className="form-input" value={form.location_name} onChange={e => f('location_name', e.target.value)} placeholder="e.g. First Baptist Church parking lot" />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '1rem' }}>
                <div style={{ gridColumn: 'span 2', minWidth: 0 }}>
                  <label style={labelSt}>Street address <span style={{ color: 'var(--color-error)' }}>*</span></label>
                  <input className="form-input" value={form.address} onChange={e => f('address', e.target.value)} placeholder="1234 Main St" />
                </div>
                <div style={{ minWidth: 0 }}>
                  <label style={labelSt}>City</label>
                  <input className="form-input" value={form.city} onChange={e => f('city', e.target.value)} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <label style={labelSt}>ZIP</label>
                  <input className="form-input" value={form.zip} onChange={e => f('zip', e.target.value)} placeholder="92020" />
                </div>
              </div>

              <Divider label="Schedule" />

              {/* Recurring toggle */}
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', cursor: 'pointer', userSelect: 'none' }}>
                <div
                  onClick={() => f('is_recurring', !form.is_recurring)}
                  style={{
                    width: 42, height: 24, borderRadius: 12, position: 'relative', transition: 'background 200ms',
                    background: form.is_recurring ? 'var(--color-primary)' : 'var(--color-surface)',
                    border: '1px solid var(--color-border)', cursor: 'pointer', flexShrink: 0,
                  }}
                >
                  <div style={{
                    position: 'absolute', top: 3, left: form.is_recurring ? 20 : 3,
                    width: 16, height: 16, borderRadius: '50%', background: 'white',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.2)', transition: 'left 200ms',
                  }} />
                </div>
                <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>Recurring event</span>
              </label>

              {/* Single date (non-recurring) */}
              {!form.is_recurring && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem' }}>
                  <div>
                    <label style={labelSt}>Date <span style={{ color: 'var(--color-error)' }}>*</span></label>
                    <input className="form-input" type="date" value={form.event_date} onChange={e => f('event_date', e.target.value)} />
                  </div>
                  <div>
                    <label style={labelSt}>Start time <span style={{ color: 'var(--color-error)' }}>*</span></label>
                    <input className="form-input" type="time" value={form.start_time_only} onChange={e => f('start_time_only', e.target.value)} />
                  </div>
                  <div>
                    <label style={labelSt}>End time <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>(optional)</span></label>
                    <input className="form-input" type="time" value={form.end_time_only} onChange={e => f('end_time_only', e.target.value)} />
                  </div>
                </div>
              )}

              {/* Multiple dates (recurring) */}
              {form.is_recurring && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>

                  {/* ── Pattern builder ── */}
                  <div style={{ background: 'var(--color-bg-light)', borderRadius: 12, border: '1px solid var(--color-border)', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Auto-generate dates</span>

                    {/* Frequency */}
                    <div>
                      <label style={labelSt}>Repeat</label>
                      <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
                        {[['daily','Daily'],['weekly','Weekly'],['biweekly','Bi-weekly'],['monthly','Monthly']].map(([val, lbl]) => (
                          <button key={val} type="button" onClick={() => rpf('frequency', val)} style={{
                            padding: '4px 14px', borderRadius: 20, fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', border: '1px solid',
                            background:   recurPattern.frequency === val ? 'var(--color-primary)' : 'var(--color-surface)',
                            color:        recurPattern.frequency === val ? 'white' : 'var(--color-text-muted)',
                            borderColor:  recurPattern.frequency === val ? 'var(--color-primary)' : 'var(--color-border)',
                          }}>{lbl}</button>
                        ))}
                      </div>
                    </div>

                    {/* Day-of-week selector (weekly / biweekly) */}
                    {(recurPattern.frequency === 'weekly' || recurPattern.frequency === 'biweekly') && (
                      <div>
                        <label style={labelSt}>On days</label>
                        <div style={{ display: 'flex', gap: '0.375rem' }}>
                          {['Su','Mo','Tu','We','Th','Fr','Sa'].map((d, i) => {
                            const on = recurPattern.days.includes(i)
                            return (
                              <button key={i} type="button" onClick={() => rpf('days', on ? recurPattern.days.filter(x => x !== i) : [...recurPattern.days, i])} style={{
                                width: 36, height: 36, borderRadius: '50%', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', border: '1px solid',
                                background:  on ? 'var(--color-primary)' : 'var(--color-surface)',
                                color:       on ? 'white' : 'var(--color-text-muted)',
                                borderColor: on ? 'var(--color-primary)' : 'var(--color-border)',
                              }}>{d}</button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Monthly-mode selector (monthly only) */}
                    {recurPattern.frequency === 'monthly' && (
                      <>
                        <div>
                          <label style={labelSt}>Monthly pattern</label>
                          <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
                            {[['date', 'Same date each month'], ['weekday', 'Same weekday pattern']].map(([val, lbl]) => (
                              <button key={val} type="button" onClick={() => rpf('monthlyMode', val)} style={{
                                padding: '4px 14px', borderRadius: 20, fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', border: '1px solid',
                                background:   recurPattern.monthlyMode === val ? 'var(--color-primary)' : 'var(--color-surface)',
                                color:        recurPattern.monthlyMode === val ? 'white' : 'var(--color-text-muted)',
                                borderColor:  recurPattern.monthlyMode === val ? 'var(--color-primary)' : 'var(--color-border)',
                              }}>{lbl}</button>
                            ))}
                          </div>
                        </div>

                        {/* Weekday-rule rows — shown when mode is 'weekday' */}
                        {recurPattern.monthlyMode === 'weekday' && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <label style={labelSt}>Weekday rules</label>
                            {recurPattern.weekdayRules.map((rule, idx) => (
                              <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                                {/* Occurrence dropdown: 1st / 2nd / 3rd / 4th / Last */}
                                <select
                                  value={rule.occurrence}
                                  onChange={e => rpf('weekdayRules', recurPattern.weekdayRules.map((r, i) =>
                                    i === idx ? { ...r, occurrence: Number(e.target.value) } : r
                                  ))}
                                  className="form-input"
                                  style={{ width: 90, flexShrink: 0 }}
                                >
                                  {[[1,'1st'],[2,'2nd'],[3,'3rd'],[4,'4th'],[-1,'Last']].map(([v, l]) => (
                                    <option key={v} value={v}>{l}</option>
                                  ))}
                                </select>
                                {/* Weekday dropdown: Sunday – Saturday */}
                                <select
                                  value={rule.weekday}
                                  onChange={e => rpf('weekdayRules', recurPattern.weekdayRules.map((r, i) =>
                                    i === idx ? { ...r, weekday: Number(e.target.value) } : r
                                  ))}
                                  className="form-input"
                                  style={{ flex: 1, minWidth: 120 }}
                                >
                                  {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((day, i) => (
                                    <option key={i} value={i}>{day}</option>
                                  ))}
                                </select>
                                {/* Remove button — only shown when there is more than one rule */}
                                {recurPattern.weekdayRules.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => rpf('weekdayRules', recurPattern.weekdayRules.filter((_, i) => i !== idx))}
                                    title="Remove this rule"
                                    style={{
                                      width: 28, height: 28, borderRadius: '50%', border: 'none', flexShrink: 0,
                                      background: 'hsla(0,84%,60%,0.12)', color: 'var(--color-error)',
                                      cursor: 'pointer', fontWeight: 700, fontSize: '1rem',
                                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    }}
                                  >×</button>
                                )}
                              </div>
                            ))}
                            {/* Add-another link */}
                            <button
                              type="button"
                              onClick={() => rpf('weekdayRules', [...recurPattern.weekdayRules, { occurrence: 1, weekday: 3 }])}
                              style={{
                                alignSelf: 'flex-start', fontSize: '0.8rem', fontWeight: 600,
                                color: 'var(--color-primary)', background: 'transparent',
                                border: 'none', cursor: 'pointer', padding: '2px 0',
                              }}
                            >+ Add another</button>
                          </div>
                        )}
                      </>
                    )}

                    {/* Date range */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                      <div>
                        <label style={labelSt}>Start date</label>
                        <input className="form-input" type="date" value={recurPattern.startDate} onChange={e => rpf('startDate', e.target.value)} />
                      </div>
                      <div>
                        <label style={labelSt}>End date</label>
                        <input className="form-input" type="date" value={recurPattern.endDate} onChange={e => rpf('endDate', e.target.value)} />
                      </div>
                    </div>

                    {/* Event time */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                      <div>
                        <label style={labelSt}>Event start time</label>
                        <input className="form-input" type="time" value={recurPattern.eventStartTime} onChange={e => rpf('eventStartTime', e.target.value)} />
                      </div>
                      <div>
                        <label style={labelSt}>Event end time <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>(optional)</span></label>
                        <input className="form-input" type="time" value={recurPattern.eventEndTime} onChange={e => rpf('eventEndTime', e.target.value)} />
                      </div>
                    </div>

                    <button type="button" onClick={generateFromPattern} style={{
                      alignSelf: 'flex-start', padding: '6px 20px', borderRadius: 8, fontSize: '0.85rem', fontWeight: 700,
                      background: 'linear-gradient(135deg, hsl(28,95%,55%), hsl(340,82%,52%))',
                      color: '#1a0a00', border: 'none', cursor: 'pointer',
                    }}>
                      ↻ Generate dates ({occurrences.filter(o => o.start_time).length} so far)
                    </button>
                  </div>

                  {/* ── Manual list ── */}
                  <div style={{ background: 'var(--color-bg-light)', borderRadius: 12, border: '1px solid var(--color-border)', overflow: 'hidden' }}>
                    <div style={{
                      padding: '0.75rem 1rem', borderBottom: '1px solid var(--color-border)',
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    }}>
                      <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                        Scheduled dates &nbsp;
                        <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>
                          ({occurrences.filter(o => o.start_time).length} set)
                        </span>
                      </span>
                      <button type="button" onClick={addOccurrence} style={{
                        padding: '4px 14px', borderRadius: 8, fontSize: '0.8rem', fontWeight: 700,
                        background: 'var(--color-primary)', color: 'white', border: 'none', cursor: 'pointer',
                      }}>
                        + Add date
                      </button>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', padding: '0.5rem', gap: '0.25rem', maxHeight: 320, overflowY: 'auto' }}>
                      {occurrences.map((occ, idx) => (
                        <div key={occ._key} style={{
                          display: 'grid', gridTemplateColumns: '1fr 1fr auto',
                          gap: '0.5rem', alignItems: 'end',
                          padding: '0.5rem 0.5rem',
                          borderRadius: 8,
                          background: idx % 2 === 1 ? 'var(--color-bg-medium)' : 'transparent',
                        }}>
                          <div>
                            {idx === 0 && <label style={{ ...labelSt, marginBottom: '0.25rem' }}>Start</label>}
                            <input
                              className="form-input"
                              type="datetime-local"
                              value={occ.start_time}
                              onChange={e => updateOccurrence(occ._key, 'start_time', e.target.value)}
                            />
                          </div>
                          <div>
                            {idx === 0 && (
                              <label style={{ ...labelSt, marginBottom: '0.25rem' }}>
                                End <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>(optional)</span>
                              </label>
                            )}
                            <input
                              className="form-input"
                              type="datetime-local"
                              value={occ.end_time}
                              onChange={e => updateOccurrence(occ._key, 'end_time', e.target.value)}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => removeOccurrence(occ._key)}
                            disabled={occurrences.length === 1}
                            title="Remove this date"
                            style={{
                              width: 30, height: 30, borderRadius: '50%', border: 'none',
                              background: occurrences.length === 1 ? 'var(--color-border)' : 'hsla(0,84%,60%,0.12)',
                              color: occurrences.length === 1 ? 'var(--color-text-muted)' : 'var(--color-error)',
                              cursor: occurrences.length === 1 ? 'not-allowed' : 'pointer',
                              fontWeight: 700, fontSize: '1.1rem',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              alignSelf: idx === 0 ? 'flex-end' : 'center',
                              flexShrink: 0,
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <Divider label="Media" />

              <div>
                <label style={labelSt}>Post image, flyer, or PDF</label>
                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.625rem' }}>
                  {['url', 'file'].map(m => (
                    <button key={m} type="button" onClick={() => setImageMode(m)} style={{
                      padding: '4px 14px', borderRadius: 20, fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', border: '1px solid',
                      background:   imageMode === m ? 'var(--color-primary)' : 'var(--color-surface)',
                      color:        imageMode === m ? 'white' : 'var(--color-text-muted)',
                      borderColor:  imageMode === m ? 'var(--color-primary)' : 'var(--color-border)',
                    }}>
                      {m === 'url' ? 'Paste URL' : 'Upload file'}
                    </button>
                  ))}
                </div>

                {imageMode === 'url' ? (
                  <input className="form-input" type="url" value={form.image_url}
                    onChange={e => { f('image_url', e.target.value); setImagePreview(e.target.value) }}
                    placeholder="https://…" />
                ) : (
                  <div
                    style={{ border: '2px dashed var(--color-border)', borderRadius: 10, padding: '1.25rem', textAlign: 'center', background: 'var(--color-bg-light)', cursor: 'pointer' }}
                    onClick={() => document.getElementById('post-image-input').click()}
                  >
                    <input id="post-image-input" type="file" accept="image/*,.pdf,.doc,.docx,.xlsx,.pptx" style={{ display: 'none' }} onChange={e => {
                      const file = e.target.files[0]
                      if (file) { setImageFile(file); setImagePreview(URL.createObjectURL(file)) }
                    }} />
                    {imageFile
                      ? <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', fontWeight: 600 }}>📎 {imageFile.name}</p>
                      : <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>Click to select an image, PDF, or flyer</p>
                    }
                  </div>
                )}

                {imagePreview && (() => {
                  const isImg = imageFile
                    ? ['jpg','jpeg','png','gif','webp','svg','avif','bmp'].includes(imageFile.name.split('.').pop().toLowerCase())
                    : ['jpg','jpeg','png','gif','webp','svg','avif','bmp'].includes(form.image_url.split('?')[0].toLowerCase().split('.').pop())
                  const isPdf = imageFile
                    ? imageFile.name.split('.').pop().toLowerCase() === 'pdf'
                    : form.image_url.split('?')[0].toLowerCase().endsWith('.pdf')
                  const filename = imageFile?.name ?? form.image_url.split('/').pop().split('?')[0]
                  return (
                    <div style={{ marginTop: '0.625rem', position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                      {isImg ? (
                        <img src={imagePreview} alt="Preview" style={{ maxHeight: 140, borderRadius: 8, border: '1px solid var(--color-border)' }} />
                      ) : (
                        <div style={{
                          display: 'flex', alignItems: 'center', gap: '0.625rem',
                          padding: '0.625rem 0.875rem', borderRadius: 8,
                          border: `1px solid ${isPdf ? 'hsla(0,70%,55%,0.3)' : 'var(--color-border)'}`,
                          background: isPdf ? 'hsla(0,70%,55%,0.06)' : 'var(--color-bg-dark)',
                        }}>
                          {isPdf
                            ? <div style={{ width: 34, height: 34, borderRadius: 7, background: '#e53935', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ color: 'white', fontSize: '0.55rem', fontWeight: 900 }}>PDF</span></div>
                            : <div style={{ width: 34, height: 34, borderRadius: 7, background: 'var(--color-bg-medium)', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>📎</div>
                          }
                          <div>
                            <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-primary)' }}>{filename}</div>
                            <div style={{ fontSize: '0.74rem', color: 'var(--color-text-muted)' }}>Ready to upload</div>
                          </div>
                        </div>
                      )}
                      <button type="button"
                        onClick={() => { setImagePreview(''); setImageFile(null); f('image_url', '') }}
                        style={{ position: 'absolute', top: -8, right: -8, width: 22, height: 22, borderRadius: '50%', background: 'var(--color-error)', color: 'white', border: 'none', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        ✕
                      </button>
                    </div>
                  )
                })()}
              </div>

              <Divider label="Options" />

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div>
                  <label style={labelSt}>Tags <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>(comma-separated)</span></label>
                  <input className="form-input" value={form.tags} onChange={e => f('tags', e.target.value)} placeholder="e.g. produce, no ID required, drive-thru" />
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', userSelect: 'none' }}>
                  <input type="checkbox" checked={form.is_active} onChange={e => f('is_active', e.target.checked)} style={{ width: 17, height: 17, flexShrink: 0 }} />
                  <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>Active (public)</span>
                </label>
              </div>

              {formError && (
                <div style={{ padding: '0.75rem 1rem', background: 'hsla(0,84%,60%,0.08)', border: '1px solid hsla(0,84%,60%,0.3)', borderRadius: 8 }}>
                  <p style={{ color: 'var(--color-error)', fontSize: '0.85rem' }}>{formError}</p>
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.75rem', paddingTop: '0.25rem' }}>
                <button type="submit" disabled={saving} style={{ ...submitBtn, flex: 1 }}>
                  {saving ? 'Saving…' : editing ? 'Update Post' : 'Publish Post'}
                </button>
                <button type="button" className="btn-secondary" onClick={cancelEdit} style={{ minWidth: 100, textAlign: 'center', justifyContent: 'center' }}>
                  {editing ? 'Cancel' : 'Clear'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* ── Section 4: Pinned Announcement (app admins only) ─ */}
        {isAppAdmin && (
          <section style={sectionCard}>
            <SectionHeader
              title="Pinned Announcement"
              icon="📌"
              open={showPinnedSection}
              onToggle={() => setShowPinnedSection(v => !v)}
            />
            {showPinnedSection && (
              <form onSubmit={handlePinnedSave} style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

                {/* Active / inactive status + remove button */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.82rem', fontWeight: 600, color: pinnedPost?.is_active ? 'var(--color-success)' : 'var(--color-text-muted)' }}>
                    {pinnedPost?.is_active
                      ? '🟢 Active — currently visible on the public feed'
                      : '⚪ No active pinned announcement'}
                  </span>
                  {pinnedPost?.is_active && (
                    <button
                      type="button"
                      disabled={pinnedRemoving}
                      onClick={handlePinnedRemove}
                      style={{ fontSize: '0.78rem', padding: '4px 12px', borderRadius: 8, border: '1px solid var(--color-error)', background: 'transparent', color: 'var(--color-error)', cursor: 'pointer', fontWeight: 600 }}
                    >
                      {pinnedRemoving ? 'Removing…' : '✕ Remove from feed'}
                    </button>
                  )}
                </div>

                <Divider label="Content" />

                <div>
                  <label style={labelSt}>Title <span style={{ color: 'var(--color-error)' }}>*</span></label>
                  <input className="form-input" required value={pinnedForm.title} onChange={e => ppf('title', e.target.value)} placeholder="e.g. June Food Drive — Urgent Need" />
                </div>

                <div>
                  <label style={labelSt}>Description</label>
                  <textarea className="form-input" rows={3} value={pinnedForm.description} onChange={e => ppf('description', e.target.value)} placeholder="Details, context, or a call to action for visitors…" style={{ resize: 'vertical' }} />
                </div>

                <div>
                  <label style={labelSt}>Announcement / Location Details Box <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>(optional, one item per line)</span></label>
                  <textarea className="form-input" rows={4} value={pinnedForm.event_details} onChange={e => ppf('event_details', e.target.value)} placeholder={'🦃 Drive-Through Thanksgiving Meal\n📅 Thanksgiving Day | 11:00 am – 12:00 pm\n📌 1011 Main St., El Cajon, CA\nFirst Come, First Served'} style={{ resize: 'vertical' }} />
                </div>

                <Divider label="Date & Links" />

                <div style={{ maxWidth: 260 }}>
                  <label style={labelSt}>Posted Date</label>
                  <input className="form-input" type="date" value={pinnedForm.posted_date} onChange={e => ppf('posted_date', e.target.value)} />
                </div>

                <LinksEditor
                  links={pinnedForm.links}
                  onChange={next => ppf('links', next)}
                />

                {pinnedError   && <p style={{ color: 'var(--color-error)',   fontSize: '0.85rem', fontWeight: 600 }}>{pinnedError}</p>}
                {pinnedSuccess && <p style={{ color: 'var(--color-success)', fontSize: '0.85rem', fontWeight: 600 }}>✓ Saved — live on the public feed.</p>}

                <div>
                  <button type="submit" disabled={pinnedSaving} style={submitBtn}>
                    {pinnedSaving ? 'Saving…' : pinnedPost?.is_active ? '📌 Update Announcement' : '📌 Publish Announcement'}
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        {/* ── Section 5: Volunteer Opportunity (app admins only) ─ */}
        {isAppAdmin && (
          <section style={sectionCard}>
            <SectionHeader
              title="Volunteer Opportunity"
              icon="🤝"
              open={showVolSection}
              onToggle={() => setShowVolSection(v => !v)}
            />
            {showVolSection && (
              <form onSubmit={handleVolSave} style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

                {/* Active / inactive status + remove button */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.82rem', fontWeight: 600, color: volOpp?.is_active ? 'var(--color-success)' : 'var(--color-text-muted)' }}>
                    {volOpp?.is_active
                      ? '🟢 Active — currently visible on the public feed'
                      : '⚪ No active volunteer opportunity'}
                  </span>
                  {volOpp?.is_active && (
                    <button
                      type="button"
                      disabled={volRemoving}
                      onClick={handleVolRemove}
                      style={{ fontSize: '0.78rem', padding: '4px 12px', borderRadius: 8, border: '1px solid var(--color-error)', background: 'transparent', color: 'var(--color-error)', cursor: 'pointer', fontWeight: 600 }}
                    >
                      {volRemoving ? 'Removing…' : '✕ Remove from feed'}
                    </button>
                  )}
                </div>

                <Divider label="Content" />

                <div>
                  <label style={labelSt}>Title <span style={{ color: 'var(--color-error)' }}>*</span></label>
                  <input className="form-input" required value={volForm.title} onChange={e => vpf('title', e.target.value)} placeholder="e.g. SD Food Bank — Senior Food Distribution Volunteers Needed" />
                </div>

                <div>
                  <label style={labelSt}>Description</label>
                  <textarea className="form-input" rows={3} value={volForm.description} onChange={e => vpf('description', e.target.value)} placeholder="Overview of the volunteer opportunity, age requirements, etc.…" style={{ resize: 'vertical' }} />
                </div>

                <div>
                  <label style={labelSt}>Event Details Box <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>(optional, one item per line — include location, time, requirements, etc.)</span></label>
                  <textarea className="form-input" rows={5} value={volForm.event_details} onChange={e => vpf('event_details', e.target.value)} placeholder={'📍 Senior Food Distribution – Meridian Baptist Church\n📅 November 13, 2026 | 12:00 pm – 3:30 pm\n📌 660 S. 3rd St, El Cajon, CA 92019\n• Closed-toe shoes required; event held outdoors\n• Must be able to lift up to 40 lbs if needed'} style={{ resize: 'vertical' }} />
                </div>

                <Divider label="Date & Links" />

                <div style={{ maxWidth: 260 }}>
                  <label style={labelSt}>Posted Date</label>
                  <input className="form-input" type="date" value={volForm.posted_date} onChange={e => vpf('posted_date', e.target.value)} />
                </div>

                <LinksEditor
                  links={volForm.links}
                  onChange={next => vpf('links', next)}
                />

                {volError   && <p style={{ color: 'var(--color-error)',   fontSize: '0.85rem', fontWeight: 600 }}>{volError}</p>}
                {volSuccess && <p style={{ color: 'var(--color-success)', fontSize: '0.85rem', fontWeight: 600 }}>✓ Saved — live on the public feed.</p>}

                <div>
                  <button type="submit" disabled={volSaving} style={submitBtn}>
                    {volSaving ? 'Saving…' : volOpp?.is_active ? '🤝 Update Volunteer Opportunity' : '🤝 Publish Volunteer Opportunity'}
                  </button>
                </div>
              </form>
            )}
          </section>
        )}
        <section style={sectionCard}>
          <div style={{ padding: '1.125rem 1.5rem', borderBottom: '1px solid var(--color-border)' }}>
            <h2 style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.05rem', fontWeight: 700, color: 'var(--color-text-primary)' }}>
              📅 Event Calendar
            </h2>
          </div>
          <div style={{ padding: '1rem', height: 480 }}>
            <style>{`
              .admin-cal .rbc-calendar { font-family: Inter, sans-serif; color: var(--color-text-primary); height: 100%; }
              .admin-cal .rbc-toolbar { display: flex; flex-wrap: nowrap; align-items: center; gap: 0.25rem; margin-bottom: 8px; }
              .admin-cal .rbc-toolbar .rbc-btn-group { display: flex; flex-wrap: nowrap; gap: 2px; }
              .admin-cal .rbc-toolbar button { color: var(--color-text-secondary); border-color: var(--color-border); background: var(--color-bg-dark); border-radius: 6px; font-size: 0.78rem; padding: 3px 10px; white-space: nowrap; cursor: pointer; }
              .admin-cal .rbc-toolbar button:hover, .admin-cal .rbc-toolbar button.rbc-active { background: var(--color-primary); color: white; border-color: var(--color-primary); }
              .admin-cal .rbc-toolbar-label { flex: 1; font-weight: 700; color: var(--color-text-primary); text-align: center; white-space: nowrap; }
              .admin-cal .rbc-header { background: var(--color-bg-dark); color: var(--color-text-secondary); border-color: var(--color-border); font-size: 0.75rem; padding: 4px 0; }
              .admin-cal .rbc-month-view, .admin-cal .rbc-agenda-view table { border-color: var(--color-border); }
              .admin-cal .rbc-day-bg { background: var(--color-bg-medium); }
              .admin-cal .rbc-off-range-bg { background: var(--color-bg-dark); opacity: 0.6; }
              .admin-cal .rbc-today { background: hsla(28,95%,55%,0.08) !important; }
              .admin-cal .rbc-event { background: var(--color-primary); border-radius: 4px; font-size: 0.72rem; border: none; padding: 1px 4px; cursor: pointer; }
              .admin-cal .rbc-event:hover { opacity: 0.85; }
              .admin-cal .rbc-show-more { color: var(--color-primary); font-size: 0.7rem; }
              .admin-cal .rbc-date-cell { color: var(--color-text-secondary); font-size: 0.75rem; padding: 2px 4px; }
              .admin-cal .rbc-date-cell.rbc-now { color: var(--color-primary); font-weight: 700; }
              .admin-cal .rbc-month-row { min-height: 56px; }
              .admin-cal .rbc-agenda-date-cell, .admin-cal .rbc-agenda-time-cell { color: var(--color-text-secondary); font-size: 0.82rem; }
              .admin-cal .rbc-agenda-event-cell { color: var(--color-text-primary); font-size: 0.82rem; cursor: pointer; }
            `}</style>
            <div className="admin-cal" style={{ height: '100%' }}>
              <Calendar
                localizer={localizer}
                events={posts.filter(p => p.start_time).map(p => ({
                  id: p.id,
                  title: p.title,
                  start: parseNaiveDate(p.start_time),
                  end: parseNaiveDate(p.end_time) ?? parseNaiveDate(p.start_time),
                  resource: p,
                }))}
                defaultView="month"
                views={['month', 'agenda']}
                style={{ height: '100%' }}
                onSelectEvent={event => startEdit(event.resource)}
                popup
              />
            </div>
          </div>
        </section>

        {/* ── Posts list ────────────────────────────────────── */}
        <section style={sectionCard}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1.125rem 1.5rem', borderBottom: '1px solid var(--color-border)' }}>
            <h2 style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.05rem', fontWeight: 700, color: 'var(--color-text-primary)' }}>
              📋 {isAppAdmin ? 'All Posts' : "Your Organization's Posts"} ({posts.length})
            </h2>
            <button className="btn-secondary" style={{ fontSize: '0.8rem', padding: '5px 12px' }} onClick={loadPosts}>↻ Refresh</button>
          </div>

          <div style={{ padding: '1rem 1.5rem' }}>
            {loadingPosts ? (
              <p style={{ color: 'var(--color-text-muted)', textAlign: 'center', padding: '2rem' }}>Loading…</p>
            ) : posts.length === 0 ? (
              <p style={{ color: 'var(--color-text-muted)', textAlign: 'center', padding: '2rem' }}>No posts yet — create one above!</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {posts.map(post => {
                  const cat = CATEGORIES.find(c => c.value === post.category)
                  return (
                    <div key={post.id} style={{
                      background: 'var(--color-bg-dark)', border: '1px solid var(--color-border)',
                      borderRadius: 12, padding: '1rem 1.25rem',
                      display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', flexWrap: 'wrap',
                    }}>
                      <div style={{ flex: 1, minWidth: 200 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.3rem' }}>
                          <span style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--color-text-primary)' }}>{post.title}</span>
                          <span className={`status-badge status-${post.status}`}>{post.status}</span>
                          {!post.is_active && <span className="status-badge status-archived">inactive</span>}
                          {post.series_id && (
                            <span style={{ fontSize: '0.72rem', color: 'var(--color-primary)', fontWeight: 700, background: 'hsla(28,95%,55%,0.1)', padding: '2px 8px', borderRadius: 20, border: '1px solid hsla(28,95%,55%,0.25)' }}>
                              🔁 series
                            </span>
                          )}
                        </div>
                        <p style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                          {cat?.label ?? post.category} · {post.address || 'No address'} · {post.start_time ? (() => { const [y, mo, d] = post.start_time.slice(0, 10).split('-').map(Number); return new Date(y, mo - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) })() : 'No date set'}
                        </p>
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', flexShrink: 0 }}>
                        <button className="btn-secondary" style={{ fontSize: '0.8rem', padding: '5px 12px' }} onClick={() => requestEdit(post)}>Edit</button>
                        <button className="btn-danger" onClick={() => requestDelete(post)}>Delete</button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* ── Series choice modal ───────────────────────────────── */}
      {seriesModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: 'var(--color-bg-medium)', border: '1px solid var(--color-border)', borderRadius: 18, padding: '2rem', maxWidth: 440, width: '100%', boxShadow: '0 8px 40px rgba(0,0,0,0.45)' }}>
            <h3 style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 700, fontSize: '1.1rem', color: 'var(--color-text-primary)', marginBottom: '0.4rem' }}>
              {seriesModal.mode === 'edit' ? '✏️ Edit Recurring Event' : '🗑️ Delete Recurring Event'}
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)', lineHeight: 1.6, marginBottom: '1.5rem' }}>
              <strong>“{seriesModal.post.title}”</strong> is part of a recurring series.{' '}
              {seriesModal.mode === 'edit'
                ? 'Edit just this occurrence, or update all future events?'
                : 'Remove just this occurrence, or delete all future events?'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
              <button
                onClick={() => seriesModal.mode === 'edit' ? confirmSeriesEdit('single') : confirmSeriesDelete('single')}
                style={{ padding: '0.75rem 1rem', borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', textAlign: 'left' }}
              >
                📅 {seriesModal.mode === 'edit' ? 'Edit This Event Only' : 'Delete This Event Only'}
              </button>
              <button
                onClick={() => seriesModal.mode === 'edit' ? confirmSeriesEdit('series') : confirmSeriesDelete('series')}
                style={{ padding: '0.75rem 1rem', borderRadius: 10, border: `1px solid ${seriesModal.mode === 'delete' ? 'var(--color-error)' : 'var(--color-primary)'}`, background: seriesModal.mode === 'delete' ? 'hsla(0,84%,60%,0.07)' : 'hsla(28,95%,55%,0.07)', color: seriesModal.mode === 'delete' ? 'var(--color-error)' : 'var(--color-primary)', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', textAlign: 'left' }}
              >
                {seriesModal.mode === 'edit' ? '🔁 Update All Future Events in Series' : '⚠️ Delete All Future Events in Series'}
              </button>
              <button
                onClick={() => setSeriesModal(null)}
                style={{ padding: '0.5rem', borderRadius: 10, border: 'none', background: 'transparent', color: 'var(--color-text-muted)', fontWeight: 600, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Recurring creation progress bar ─────────────────── */}
      {createProgress && (
        <div style={{
          position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 9999,
          background: 'linear-gradient(135deg, hsl(220,18%,14%) 0%, hsl(220,16%,18%) 100%)',
          borderTop: '1px solid var(--color-border)',
          padding: '0.875rem 2rem',
          boxShadow: '0 -4px 24px rgba(0,0,0,0.4)',
          animation: 'slideUpBar 0.3s ease-out',
        }}>
          <style>{`@keyframes slideUpBar { from { transform: translateY(100%); opacity: 0 } to { transform: translateY(0); opacity: 1 } }`}</style>
          <div style={{ maxWidth: 1000, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <span style={{
                  width: 28, height: 28, borderRadius: '50%',
                  background: 'linear-gradient(135deg, hsl(28,95%,55%), hsl(340,82%,52%))',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: '0.75rem', flexShrink: 0,
                  animation: 'spin 1s linear infinite',
                }}>⟳</span>
                <style>{`@keyframes spin { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }`}</style>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--color-text-primary)' }}>
                    Creating event {createProgress.current} of {createProgress.total}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', marginTop: 1 }}>
                    {createProgress.label}
                  </div>
                </div>
              </div>
              <span style={{
                fontWeight: 800, fontSize: '0.95rem',
                background: 'linear-gradient(135deg, hsl(28,95%,55%), hsl(340,82%,52%))',
                WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
              }}>
                {Math.round((createProgress.current / createProgress.total) * 100)}%
              </span>
            </div>
            {/* Progress track */}
            <div style={{ height: 6, background: 'var(--color-bg-dark)', borderRadius: 3, overflow: 'hidden' }}>
              <div style={{
                height: '100%', borderRadius: 3,
                background: 'linear-gradient(90deg, hsl(28,95%,55%), hsl(340,82%,52%))',
                width: `${(createProgress.current / createProgress.total) * 100}%`,
                transition: 'width 400ms cubic-bezier(0.4,0,0.2,1)',
                boxShadow: '0 0 8px hsla(28,95%,55%,0.6)',
              }} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SectionHeader({ title, icon, open, onToggle }) {
  return (
    <div onClick={onToggle} style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      padding: '1.125rem 1.5rem',
      borderBottom: open ? '1px solid var(--color-border)' : 'none',
      cursor: 'pointer', userSelect: 'none',
    }}>
      <h2 style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.05rem', fontWeight: 700, color: 'var(--color-text-primary)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <span>{icon}</span> {title}
      </h2>
      <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', fontWeight: 600 }}>{open ? 'Collapse ▲' : 'Expand ▼'}</span>
    </div>
  )
}

function Divider({ label }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', whiteSpace: 'nowrap' }}>{label}</span>
      <div style={{ flex: 1, height: 1, background: 'var(--color-border)' }} />
    </div>
  )
}

function LinksEditor({ links = [], onChange }) {
  function updateAt(index, key, val) {
    const next = links.map((l, i) => i === index ? { ...l, [key]: val } : l)
    onChange(next)
  }
  function removeAt(index) {
    onChange(links.filter((_, i) => i !== index))
  }
  function addLink() {
    onChange([...links, { label: '', url: '' }])
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
        <label style={{ ...labelSt, marginBottom: 0 }}>
          Links <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>(optional — add 0 or as many as needed)</span>
        </label>
        <button
          type="button"
          onClick={addLink}
          style={{
            fontSize: '0.78rem', padding: '4px 12px', borderRadius: 8,
            border: '1px solid var(--color-primary)', background: 'transparent',
            color: 'var(--color-primary)', cursor: 'pointer', fontWeight: 600,
          }}
        >
          + Add Link
        </button>
      </div>

      {links.map((item, idx) => (
        <div key={idx} style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1.35fr 28px',
          gap: '0.5rem',
          alignItems: 'center',
        }}>
          <input
            className="form-input"
            style={{ minWidth: 0, padding: '0.45rem 0.7rem' }}
            value={item.label}
            onChange={e => updateAt(idx, 'label', e.target.value)}
            placeholder={`Link ${idx + 1} label (optional)`}
          />
          <input
            className="form-input"
            style={{ minWidth: 0, padding: '0.45rem 0.7rem' }}
            type="url"
            value={item.url}
            onChange={e => updateAt(idx, 'url', e.target.value)}
            placeholder="https://…"
          />
          <button
            type="button"
            onClick={() => removeAt(idx)}
            title="Remove link"
            aria-label={`Remove link ${idx + 1}`}
            style={{
              width: 28,
              height: 28,
              padding: 0,
              borderRadius: '50%',
              border: '1px solid transparent',
              background: 'transparent',
              color: 'var(--color-text-muted)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '0.8rem',
              lineHeight: 1,
              transition: 'all 150ms ease',
            }}
            onMouseEnter={e => {
              e.currentTarget.style.color = 'var(--color-error)'
              e.currentTarget.style.background = 'hsla(0, 72%, 51%, 0.1)'
            }}
            onMouseLeave={e => {
              e.currentTarget.style.color = 'var(--color-text-muted)'
              e.currentTarget.style.background = 'transparent'
            }}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  )
}

const sectionCard = {
  background: 'var(--color-bg-medium)',
  border: '1px solid var(--color-border)',
  borderRadius: 18,
  boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
  overflow: 'hidden',
}

const labelSt = {
  display: 'block', fontSize: '0.82rem', fontWeight: 600,
  color: 'var(--color-text-secondary)', marginBottom: '0.35rem',
}

const submitBtn = {
  padding: '0.85rem 1.5rem',
  background: 'linear-gradient(135deg, hsl(28,95%,55%), hsl(340,82%,52%))',
  border: 'none', borderRadius: 12,
  color: '#1a0a00', fontWeight: 800, fontSize: '0.9rem',
  letterSpacing: '0.4px', textTransform: 'uppercase',
  cursor: 'pointer', boxShadow: '0 4px 16px rgba(255,111,35,0.25)',
  transition: 'all 200ms ease',
}

const hdrBtn = {
  background: 'rgba(255,255,255,0.2)', color: 'white',
  padding: '7px 16px', borderRadius: 10,
  fontWeight: 600, fontSize: '0.82rem',
  textDecoration: 'none', border: '1px solid rgba(255,255,255,0.3)',
}
