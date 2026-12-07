import {
  View, Text, Image, ScrollView, TouchableOpacity, TextInput,
  StyleSheet, SafeAreaView, KeyboardAvoidingView, Platform,
  Modal, ActivityIndicator, Alert, Dimensions,
} from 'react-native'
import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { WebView } from 'react-native-webview'
import { useAuth } from '../../contexts/AuthContext'
import { supabase } from '../../lib/supabase'
import WeightChart from '../checkins/WeightChart'
import { BrandColors } from '../../lib/theme'
import { useBrand } from '../../contexts/BrandContext'

const SCREEN_WIDTH = Dimensions.get('window').width

// ── Types ─────────────────────────────────────────────────────────────────────

type CheckIn = {
  id: string
  due_date: string
  status: 'pending' | 'submitted'
  weight_lbs: number | null
  training_rating: number | null
  nutrition_rating: number | null
  sleep_rating: number | null
  energy_rating: number | null
  notes: string | null
  submitted_at: string | null
}

type Question = {
  id: string
  type: 'text' | 'textarea' | 'number' | 'yes_no' | 'scale' | 'multiple_choice' | 'multi_select'
  label: string
  required: boolean
  min?: number
  max?: number
  min_label?: string
  max_label?: string
  options?: string[]
}

type FormTemplate = {
  id: string
  title: string
  description: string | null
  form_type: 'questionnaire' | 'document'
  document_content: string | null
  pdf_url: string | null
  category: string
  questions: Question[]
}

type Assignment = {
  id: string
  status: 'pending' | 'completed' | 'overdue' | 'error'
  assigned_at: string
  form_template: FormTemplate
}

type Props = {
  checkIns: CheckIn[]
  onCheckInSubmitted: () => void
}

// ── Signature pad HTML ────────────────────────────────────────────────────────

const SIG_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    html,body{width:100%;height:100%;background:#0d0d0d;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px}
    canvas{touch-action:none;border-radius:12px;background:#1a1a1a;border:1px dashed #404040;display:block}
    .row{display:flex;gap:10px}
    .btn{padding:10px 22px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;border:none}
    .clear{background:#262626;color:#888}
    .done{background:#f59e0b;color:#111}
    .hint{font-size:11px;color:#4a4a4a;font-family:system-ui;position:absolute;pointer-events:none}
  </style>
</head>
<body>
  <div style="position:relative;display:inline-block">
    <canvas id="c" width="320" height="160"></canvas>
    <span class="hint" id="hint" style="top:50%;left:50%;transform:translate(-50%,-50%)">Sign here</span>
  </div>
  <div class="row">
    <button class="btn clear" id="clrBtn">Clear</button>
    <button class="btn done" id="doneBtn">Submit</button>
  </div>
  <script>
    var canvas=document.getElementById('c'),ctx=canvas.getContext('2d'),hint=document.getElementById('hint');
    ctx.strokeStyle='#f59e0b';ctx.lineWidth=2.2;ctx.lineCap='round';ctx.lineJoin='round';
    var drawing=false,lx,ly,touched=false;
    function pos(e){var r=canvas.getBoundingClientRect(),t=e.touches?e.touches[0]:e;return[(t.clientX-r.left)*(canvas.width/r.width),(t.clientY-r.top)*(canvas.height/r.height)]}
    function down(e){drawing=true;var p=pos(e);lx=p[0];ly=p[1];if(!touched){touched=true;hint.style.display='none'}}
    function move(e){e.preventDefault();if(!drawing)return;var p=pos(e);ctx.beginPath();ctx.moveTo(lx,ly);ctx.lineTo(p[0],p[1]);ctx.stroke();lx=p[0];ly=p[1]}
    function up(){drawing=false}
    canvas.addEventListener('mousedown',down);
    canvas.addEventListener('mousemove',move);
    canvas.addEventListener('mouseup',up);
    canvas.addEventListener('touchstart',down,{passive:false});
    canvas.addEventListener('touchmove',move,{passive:false});
    canvas.addEventListener('touchend',up);
    document.getElementById('clrBtn').onclick=function(){ctx.clearRect(0,0,canvas.width,canvas.height);touched=false;hint.style.display=''};
    document.getElementById('doneBtn').onclick=function(){
      if(!touched){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage('empty');return}
      window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(canvas.toDataURL('image/png'))
    };
  </script>
</body>
</html>`

// ── Helpers ───────────────────────────────────────────────────────────────────

const RATING_LABELS = ['', 'Poor', 'Below avg', 'Average', 'Good', 'Great']

function substituteVars(text: string, clientName: string): string {
  const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  return text
    .replace(/\{\{effective_date\}\}/g, today)
    .replace(/\{\{company_name\}\}/g, "Sarah's Summer Challenge")
    .replace(/\{\{client_name\}\}/g, clientName)
    .replace(/\{\{payment_terms\}\}/g, '3 monthly payments of $297')
    .replace(/\{\{payment_method\}\}/g, 'direct bank transfer')
}

function formatDate(dateStr: string) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  })
}

// ── Sub-components ────────────────────────────────────────────────────────────

function RatingPicker({ label, value, onChange }: {
  label: string; value: number; onChange: (v: number) => void
}) {
  const { colors: c } = useBrand()
  const styles = useMemo(() => makeStyles(c), [c])
  return (
    <View style={styles.ratingBlock}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.ratingRow}>
        {[1,2,3,4,5].map(n => (
          <TouchableOpacity
            key={n}
            style={[styles.ratingBtn, value === n && styles.ratingBtnActive]}
            onPress={() => onChange(n)}
          >
            <Text style={[styles.ratingNum, value === n && styles.ratingNumActive]}>{n}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {value > 0 && <Text style={styles.ratingDesc}>{RATING_LABELS[value]}</Text>}
    </View>
  )
}

function RatingChip({ label, value }: { label: string; value: number }) {
  const { colors: c } = useBrand()
  const styles = useMemo(() => makeStyles(c), [c])
  return (
    <View style={styles.chip}>
      <Text style={styles.chipText}>{label} {value}/5</Text>
    </View>
  )
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function TasksScreen({ checkIns, onCheckInSubmitted }: Props) {
  const { colors: c } = useBrand()
  const styles = useMemo(() => makeStyles(c), [c])
  const { user } = useAuth()
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [clientName, setClientName]   = useState('Client')
  const [formsLoading, setFormsLoading] = useState(true)

  // Document modal
  const [activeDoc, setActiveDoc]           = useState<Assignment | null>(null)
  const [existingSigUrl, setExistingSigUrl] = useState<string | null>(null)
  const [showSigPad, setShowSigPad]         = useState(false)
  const [submitting, setSubmitting]         = useState(false)
  const webViewRef = useRef<WebView>(null)

  // Questionnaire state
  const [answers, setAnswers]       = useState<Record<string, unknown>>({})
  const [qSubmitting, setQSubmitting] = useState(false)

  // Reset questionnaire answers when the active form changes
  useEffect(() => { setAnswers({}) }, [activeDoc?.id])

  // Load existing signature scoped to this exact assignment (not global profile).
  // This ensures a re-sent form always starts blank.
  useEffect(() => {
    if (!activeDoc || !user) { setExistingSigUrl(null); return }
    let cancelled = false
    ;(async () => {
      const { data: response } = await supabase
        .from('form_responses')
        .select('signature_url')
        .eq('assignment_id', activeDoc.id)
        .not('signature_url', 'is', null)
        .maybeSingle()
      if (!cancelled) setExistingSigUrl(response?.signature_url ?? null)
    })()
    return () => { cancelled = true }
  }, [activeDoc?.id, user?.id])

  // Check-in state
  const pending     = checkIns.find(ci => ci.status === 'pending') ?? null
  const submitted   = checkIns.filter(ci => ci.status === 'submitted')
  const [weight,    setWeight]    = useState('')
  const [training,  setTraining]  = useState(0)
  const [nutrition, setNutrition] = useState(0)
  const [sleep,     setSleep]     = useState(0)
  const [energy,    setEnergy]    = useState(0)
  const [notes,     setNotes]     = useState('')
  const [ciSaving,  setCiSaving]  = useState(false)
  const [ciError,   setCiError]   = useState('')
  const [justSubmitted, setJustSubmitted] = useState(false)

  const fetchForms = useCallback(async () => {
    if (!user) return
    const [{ data: profile }, { data: rows, error: rowsErr }] = await Promise.all([
      supabase.from('profiles').select('first_name, last_name').eq('id', user.id).single(),
      supabase
        .from('form_assignments')
        .select(`
          id, status, assigned_at,
          form_template:form_templates ( id, title, description, form_type, document_content, pdf_url, category, questions )
        `)
        .eq('client_id', user.id)
        .neq('status', 'completed')
        .order('assigned_at', { ascending: false }),
    ])
    if (rowsErr) {
      console.error('[fetchForms] form_assignments query failed:', JSON.stringify(rowsErr))
      Alert.alert('Could not load forms', rowsErr.message)
    } else {
      console.log('[fetchForms] rows returned:', rows?.length ?? 0, JSON.stringify(rows?.map(r => ({ id: r.id, status: r.status, has_template: !!(r as any).form_template }))))
    }
    const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || 'Client'
    setClientName(name)
    setAssignments((rows ?? []) as unknown as Assignment[])
    setFormsLoading(false)
  }, [user])

  useEffect(() => { fetchForms() }, [fetchForms])

  // ── Check-in submit ──────────────────────────────────────────────────────────

  async function submitCheckIn() {
    if (!pending) return
    setCiSaving(true)
    setCiError('')
    const { error } = await supabase
      .from('check_ins')
      .update({
        status: 'submitted',
        weight_lbs:       weight ? parseFloat(weight) : null,
        training_rating:  training  || null,
        nutrition_rating: nutrition || null,
        sleep_rating:     sleep     || null,
        energy_rating:    energy    || null,
        notes:            notes.trim() || null,
        submitted_at:     new Date().toISOString(),
      })
      .eq('id', pending.id)

    setCiSaving(false)
    if (error) { setCiError(error.message); return }
    setJustSubmitted(true)
    onCheckInSubmitted()
  }

  // ── Signature submit ─────────────────────────────────────────────────────────

  function handleSignBtn() {
    if (!existingSigUrl) { setShowSigPad(true); return }
    Alert.alert(
      'Submit signature',
      'Submit your saved signature for this document?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Submit', style: 'default', onPress: resubmitExisting },
      ]
    )
  }

  async function reportDocError() {
    if (!activeDoc) return
    Alert.alert(
      'Notify coach?',
      'This will flag the document as unavailable and let your coach know they need to re-send it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Notify coach',
          style: 'default',
          onPress: async () => {
            const { error } = await supabase
              .from('form_assignments')
              .update({ status: 'error' })
              .eq('id', activeDoc.id)
            if (error) {
              Alert.alert('Error', error.message)
              return
            }
            setActiveDoc(null)
            await fetchForms()
            Alert.alert('Done', 'Your coach has been notified and will re-send the document.')
          },
        },
      ]
    )
  }

  async function resubmitExisting() {
    if (!activeDoc || !user || !existingSigUrl) return
    setSubmitting(true)
    try {
      await submitSignature(existingSigUrl)
    } catch (err: unknown) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to submit')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSignatureMessage(event: { nativeEvent: { data: string } }) {
    const data = event.nativeEvent.data
    if (data === 'empty') {
      Alert.alert('Signature required', 'Please sign before submitting.')
      return
    }
    if (!activeDoc || !user) return
    setSubmitting(true)
    try {
      const base64 = data.replace(/^data:image\/png;base64,/, '')
      const binary  = atob(base64)
      const bytes   = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

      // Unique timestamp ensures a fresh URL on every re-signature, bypassing
      // CDN caching of the old image at the same path.
      const storagePath = `${user.id}/form-${activeDoc.id}-sig-${Date.now()}.png`
      const { error: uploadErr } = await supabase.storage
        .from('signatures')
        .upload(storagePath, bytes.buffer, { contentType: 'image/png' })
      if (uploadErr) throw uploadErr

      // Use public URL (permanent, no expiry — bucket must be public)
      const { data: { publicUrl } } = supabase.storage
        .from('signatures')
        .getPublicUrl(storagePath)

      // Also save as the client's reusable signature on their profile
      const savedPath = `${user.id}/signature.png`
      await supabase.storage
        .from('signatures')
        .upload(savedPath, bytes.buffer, { upsert: true, contentType: 'image/png' })
      const { data: { publicUrl: savedUrl } } = supabase.storage
        .from('signatures')
        .getPublicUrl(savedPath)
      await supabase.from('profiles').update({ saved_signature_url: savedUrl }).eq('id', user.id)

      await submitSignature(publicUrl)
    } catch (err: unknown) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to submit')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitSignature(signatureUrl: string) {
    if (!activeDoc || !user) return
    const submittedAt = new Date().toISOString()

    const { error: respErr } = await supabase.from('form_responses').upsert(
      {
        assignment_id:    activeDoc.id,
        client_id:        user.id,
        form_template_id: activeDoc.form_template.id,
        responses:        {},
        signature_url:    signatureUrl,
        signer_name:      clientName,
        signer_user_id:   user.id,
        signer_email:     user.email,
        submitted_at:     submittedAt,
      },
      { onConflict: 'assignment_id' }
    )
    if (respErr) throw new Error(respErr.message)

    const { error: updateErr } = await supabase
      .from('form_assignments')
      .update({ status: 'completed', completed_at: submittedAt })
      .eq('id', activeDoc.id)
    if (updateErr) throw new Error(updateErr.message)

    setShowSigPad(false)
    setActiveDoc(null)
    await fetchForms()
    Alert.alert('Signed!', 'Your document has been sent to your coach.')
  }

  async function submitQuestionnaire() {
    if (!activeDoc || !user) return
    const questions = activeDoc.form_template.questions ?? []
    const unanswered = questions.filter(q => {
      if (!q.required) return false
      const a = answers[q.id]
      if (a === undefined || a === null || a === '') return true
      if (Array.isArray(a) && (a as unknown[]).length === 0) return true
      return false
    })
    if (unanswered.length > 0) {
      Alert.alert('Missing answers', `Please answer all required questions (${unanswered.length} remaining).`)
      return
    }
    setQSubmitting(true)
    try {
      const submittedAt = new Date().toISOString()
      const { error: respErr } = await supabase.from('form_responses').upsert(
        {
          assignment_id:    activeDoc.id,
          client_id:        user.id,
          form_template_id: activeDoc.form_template.id,
          responses:        answers,
          submitted_at:     submittedAt,
        },
        { onConflict: 'assignment_id' }
      )
      if (respErr) throw new Error(respErr.message)
      const { error: updateErr } = await supabase
        .from('form_assignments')
        .update({ status: 'completed', completed_at: submittedAt })
        .eq('id', activeDoc.id)
      if (updateErr) throw new Error(updateErr.message)
      setActiveDoc(null)
      setAnswers({})
      await fetchForms()
      Alert.alert('Done!', 'Your responses have been sent to your coach.')
    } catch (err: unknown) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to submit')
    } finally {
      setQSubmitting(false)
    }
  }

  // ── Render ───────────────────────────────────────────────────────────────────

  const pendingForms  = assignments.filter(a => a.status !== 'error')
  const reportedForms = assignments.filter(a => a.status === 'error')
  const formsCount    = pendingForms.length + reportedForms.length
  const checkInCount  = pending && !justSubmitted ? 1 : 0
  const pendingCount  = formsCount + checkInCount

  const [activeTab, setActiveTab] = useState<'checkins' | 'forms'>('checkins')

  return (
    <>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <SafeAreaView style={styles.container}>
          <View style={styles.header}>
            <Text style={styles.heading}>Tasks</Text>
            {pendingCount > 0 && (
              <View style={styles.headerBadge}>
                <Text style={styles.headerBadgeText}>{pendingCount} pending</Text>
              </View>
            )}
          </View>

          {/* ── Tab toggle ── */}
          <View style={styles.tabToggleWrap}>
            <View style={styles.tabToggle}>
              <TouchableOpacity
                style={[styles.tabToggleBtn, activeTab === 'checkins' && styles.tabToggleBtnActive]}
                onPress={() => setActiveTab('checkins')}
                activeOpacity={0.8}
              >
                <Text style={[styles.tabToggleText, activeTab === 'checkins' && styles.tabToggleTextActive]}>
                  Progress & Check-ins
                </Text>
                {checkInCount > 0 && (
                  <View style={styles.tabToggleDot} />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabToggleBtn, activeTab === 'forms' && styles.tabToggleBtnActive]}
                onPress={() => setActiveTab('forms')}
                activeOpacity={0.8}
              >
                <Text style={[styles.tabToggleText, activeTab === 'forms' && styles.tabToggleTextActive]}>
                  Forms
                </Text>
                {formsCount > 0 && (
                  <View style={styles.tabToggleDot} />
                )}
              </TouchableOpacity>
            </View>
          </View>

          {/* ── Progress & Check-ins tab ── */}
          {activeTab === 'checkins' && (
            <>
              <ScrollView
                contentContainerStyle={[styles.scroll, pending && !justSubmitted && { paddingBottom: 100 }]}
                showsVerticalScrollIndicator={false}
              >
                {/* Visual due flag */}
                {pending && !justSubmitted && (
                  <View style={styles.dueFlagCard}>
                    <View style={styles.dueFlagIcon}>
                      <Text style={styles.dueFlagIconText}>🔔</Text>
                    </View>
                    <View style={styles.dueFlagBody}>
                      <Text style={styles.dueFlagTitle}>Check-in Due</Text>
                      <Text style={styles.dueFlagDate}>Due {formatDate(pending.due_date)}</Text>
                    </View>
                    <View style={styles.dueFlagPill}>
                      <Text style={styles.dueFlagPillText}>Action needed</Text>
                    </View>
                  </View>
                )}

                {/* Check-in form */}
                {pending && !justSubmitted && (
                  <View style={styles.section}>
                    <Text style={styles.sectionLabel}>This week&apos;s check-in</Text>
                    <View style={styles.fieldBlock}>
                      <Text style={styles.fieldLabel}>Body weight (lbs)</Text>
                      <TextInput
                        style={styles.input}
                        value={weight}
                        onChangeText={setWeight}
                        placeholder="e.g. 175.5"
                        placeholderTextColor={c.textDisabled}
                        keyboardType="decimal-pad"
                      />
                    </View>
                    <RatingPicker label="Training this week"  value={training}  onChange={setTraining}  />
                    <RatingPicker label="Nutrition this week" value={nutrition} onChange={setNutrition} />
                    <RatingPicker label="Sleep quality"       value={sleep}     onChange={setSleep}     />
                    <RatingPicker label="Energy levels"       value={energy}    onChange={setEnergy}    />
                    <View style={styles.fieldBlock}>
                      <Text style={styles.fieldLabel}>Notes (optional)</Text>
                      <TextInput
                        style={[styles.input, styles.inputMultiline]}
                        value={notes}
                        onChangeText={setNotes}
                        placeholder="Anything worth sharing with your coach…"
                        placeholderTextColor={c.textDisabled}
                        multiline
                        numberOfLines={4}
                        textAlignVertical="top"
                      />
                    </View>
                    {!!ciError && <Text style={styles.errorText}>{ciError}</Text>}
                  </View>
                )}

                {justSubmitted && (
                  <View style={styles.successCard}>
                    <Text style={styles.successIcon}>✓</Text>
                    <Text style={styles.successTitle}>Check-in submitted</Text>
                    <Text style={styles.successBody}>Your coach will review it shortly.</Text>
                  </View>
                )}

                {!pending && !justSubmitted && (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyTitle}>No check-in due</Text>
                    <Text style={styles.emptyBody}>Your coach will schedule your next check-in soon.</Text>
                  </View>
                )}

                {/* Weight chart */}
                {submitted.filter(ci => ci.weight_lbs !== null).length >= 2 && (
                  <View style={{ marginTop: 32 }}>
                    <Text style={[styles.sectionLabel, { marginBottom: 12 }]}>Progress</Text>
                    <WeightChart
                      data={submitted
                        .filter(ci => ci.weight_lbs !== null)
                        .map(ci => ({ date: ci.due_date, weight: ci.weight_lbs! }))
                        .reverse()}
                    />
                  </View>
                )}

                {/* Past check-ins */}
                {submitted.length > 0 && (
                  <View style={[styles.section, { marginTop: 32 }]}>
                    <Text style={styles.sectionLabel}>Past check-ins</Text>
                    {submitted.map(ci => (
                      <View key={ci.id} style={styles.pastCard}>
                        <View style={styles.pastCardRow}>
                          <Text style={styles.pastDate}>Week of {formatDate(ci.due_date)}</Text>
                          {ci.weight_lbs && <Text style={styles.pastWeight}>{ci.weight_lbs} lbs</Text>}
                        </View>
                        <View style={styles.ratingChips}>
                          {ci.training_rating  && <RatingChip label="Training"  value={ci.training_rating}  />}
                          {ci.nutrition_rating && <RatingChip label="Nutrition" value={ci.nutrition_rating} />}
                          {ci.sleep_rating     && <RatingChip label="Sleep"     value={ci.sleep_rating}     />}
                          {ci.energy_rating    && <RatingChip label="Energy"    value={ci.energy_rating}    />}
                        </View>
                        {ci.notes && <Text style={styles.pastNotes} numberOfLines={2}>{ci.notes}</Text>}
                      </View>
                    ))}
                  </View>
                )}

                <View style={{ height: 40 }} />
              </ScrollView>

              {/* Sticky submit button */}
              {pending && !justSubmitted && (
                <View style={styles.submitFooter}>
                  <TouchableOpacity
                    style={[styles.submitBtn, ciSaving && styles.submitBtnDisabled]}
                    onPress={submitCheckIn}
                    disabled={ciSaving}
                  >
                    <Text style={styles.submitBtnText}>{ciSaving ? 'Submitting…' : 'Submit check-in'}</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}

          {/* ── Forms tab ── */}
          {activeTab === 'forms' && (
            <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

              {/* Forms to sign */}
              {!formsLoading && pendingForms.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Forms to sign</Text>
                  {pendingForms.filter(a => a.form_template != null).map(a => {
                    const isDoc = a.form_template.form_type === 'document'
                    const date  = new Date(a.assigned_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    return (
                      <TouchableOpacity
                        key={a.id}
                        style={styles.formCard}
                        onPress={() => setActiveDoc(a)}
                        activeOpacity={0.8}
                      >
                        <View style={styles.formCardLeft}>
                          <Text style={styles.formCardIcon}>{isDoc ? '📄' : '📋'}</Text>
                          <View style={styles.formCardMeta}>
                            <Text style={styles.formCardTitle}>{a.form_template.title}</Text>
                            <Text style={styles.formCardSub}>
                              {isDoc ? 'Tap to read & sign · ' : 'Tap to complete · '}
                              <Text style={styles.formCardDate}>Sent {date}</Text>
                            </Text>
                          </View>
                        </View>
                        {isDoc && (
                          <View style={styles.sigBadge}>
                            <Text style={styles.sigBadgeText}>Sig. required</Text>
                          </View>
                        )}
                        <Text style={styles.formCardChevron}>›</Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              )}

              {/* Reported forms */}
              {!formsLoading && reportedForms.length > 0 && (
                <View style={[styles.section, pendingForms.length > 0 && { marginTop: 24 }]}>
                  <Text style={styles.sectionLabel}>Reported</Text>
                  {reportedForms.map(a => {
                    const isDoc = a.form_template.form_type === 'document'
                    const date  = new Date(a.assigned_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    return (
                      <View key={a.id} style={styles.reportedCard}>
                        <View style={styles.formCardLeft}>
                          <Text style={styles.formCardIcon}>{isDoc ? '📄' : '📋'}</Text>
                          <View style={styles.formCardMeta}>
                            <Text style={styles.formCardTitle}>{a.form_template.title}</Text>
                            <Text style={styles.formCardSub}>
                              Coach notified · <Text style={styles.formCardDate}>Sent {date}</Text>
                            </Text>
                          </View>
                        </View>
                        <View style={styles.reportedBadge}>
                          <Text style={styles.reportedBadgeText}>Pending review</Text>
                        </View>
                      </View>
                    )
                  })}
                </View>
              )}

              {/* Empty state */}
              {!formsLoading && pendingForms.length === 0 && reportedForms.length === 0 && (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyTitle}>No forms yet</Text>
                  <Text style={styles.emptyBody}>Your coach will send forms here when they're ready.</Text>
                </View>
              )}

              <View style={{ height: 40 }} />
            </ScrollView>
          )}

        </SafeAreaView>
      </KeyboardAvoidingView>

      {/* ── Document viewer + signature pad (single modal, no close/reopen) ── */}
      <Modal
        visible={!!activeDoc}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          if (showSigPad) setShowSigPad(false)
          else setActiveDoc(null)
        }}
      >
        <SafeAreaView style={styles.modalContainer}>
          {activeDoc && !showSigPad && (
            <>
              <View style={styles.modalHeader}>
                <TouchableOpacity onPress={() => setActiveDoc(null)} style={styles.modalCloseBtn}>
                  <Text style={styles.modalCloseText}>✕</Text>
                </TouchableOpacity>
                <Text style={styles.modalTitle} numberOfLines={1}>{activeDoc.form_template.title}</Text>
                <View style={{ width: 32 }} />
              </View>

              <ScrollView contentContainerStyle={styles.docScroll}>
                {activeDoc.form_template.form_type === 'questionnaire' ? (
                  <View style={styles.qContainer}>
                    {!!activeDoc.form_template.description && (
                      <Text style={styles.qDesc}>{activeDoc.form_template.description}</Text>
                    )}
                    {(activeDoc.form_template.questions ?? []).map((q, qi) => (
                      <View key={q.id} style={styles.qBlock}>
                        <Text style={styles.qLabel}>
                          {qi + 1}. {q.label}{q.required ? ' *' : ''}
                        </Text>
                        {q.type === 'scale' && (
                          <View>
                            <View style={styles.qScaleRow}>
                              {Array.from(
                                { length: (q.max ?? 10) - (q.min ?? 1) + 1 },
                                (_, i) => i + (q.min ?? 1)
                              ).map(n => (
                                <TouchableOpacity
                                  key={n}
                                  style={[styles.qScaleBtn, answers[q.id] === n && styles.qScaleBtnActive]}
                                  onPress={() => setAnswers(a => ({ ...a, [q.id]: n }))}
                                >
                                  <Text style={[styles.qScaleNum, answers[q.id] === n && styles.qScaleNumActive]}>{n}</Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                            {(q.min_label || q.max_label) && (
                              <View style={styles.qScaleLabels}>
                                <Text style={styles.qScaleLabel}>{q.min_label ?? ''}</Text>
                                <Text style={styles.qScaleLabel}>{q.max_label ?? ''}</Text>
                              </View>
                            )}
                          </View>
                        )}
                        {q.type === 'text' && (
                          <TextInput
                            style={styles.input}
                            value={(answers[q.id] as string) ?? ''}
                            onChangeText={v => setAnswers(a => ({ ...a, [q.id]: v }))}
                            placeholder="Your answer…"
                            placeholderTextColor={c.textDisabled}
                          />
                        )}
                        {q.type === 'textarea' && (
                          <TextInput
                            style={[styles.input, styles.inputMultiline]}
                            value={(answers[q.id] as string) ?? ''}
                            onChangeText={v => setAnswers(a => ({ ...a, [q.id]: v }))}
                            placeholder="Your answer…"
                            placeholderTextColor={c.textDisabled}
                            multiline
                            numberOfLines={4}
                            textAlignVertical="top"
                          />
                        )}
                        {q.type === 'number' && (
                          <TextInput
                            style={styles.input}
                            value={(answers[q.id] as string) ?? ''}
                            onChangeText={v => setAnswers(a => ({ ...a, [q.id]: v }))}
                            placeholder="0"
                            placeholderTextColor={c.textDisabled}
                            keyboardType="numeric"
                          />
                        )}
                        {q.type === 'yes_no' && (
                          <View style={styles.qYesNoRow}>
                            {(['Yes', 'No'] as const).map(opt => (
                              <TouchableOpacity
                                key={opt}
                                style={[styles.qOption, answers[q.id] === opt && styles.qOptionActive]}
                                onPress={() => setAnswers(a => ({ ...a, [q.id]: opt }))}
                              >
                                <Text style={[styles.qOptionText, answers[q.id] === opt && styles.qOptionTextActive]}>{opt}</Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}
                        {q.type === 'multiple_choice' && (
                          <View style={styles.qOptionsCol}>
                            {(q.options ?? []).map(opt => (
                              <TouchableOpacity
                                key={opt}
                                style={[styles.qOption, answers[q.id] === opt && styles.qOptionActive]}
                                onPress={() => setAnswers(a => ({ ...a, [q.id]: opt }))}
                              >
                                <Text style={[styles.qOptionText, answers[q.id] === opt && styles.qOptionTextActive]}>{opt}</Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}
                        {q.type === 'multi_select' && (
                          <View style={styles.qOptionsCol}>
                            {(q.options ?? []).map(opt => {
                              const sel = ((answers[q.id] as string[]) ?? []).includes(opt)
                              return (
                                <TouchableOpacity
                                  key={opt}
                                  style={[styles.qOption, sel && styles.qOptionActive]}
                                  onPress={() => setAnswers(a => {
                                    const prev = (a[q.id] as string[]) ?? []
                                    return { ...a, [q.id]: sel ? prev.filter(x => x !== opt) : [...prev, opt] }
                                  })}
                                >
                                  <Text style={[styles.qOptionText, sel && styles.qOptionTextActive]}>{opt}</Text>
                                </TouchableOpacity>
                              )
                            })}
                          </View>
                        )}
                      </View>
                    ))}
                    <TouchableOpacity
                      style={[styles.submitBtn, qSubmitting && styles.submitBtnDisabled]}
                      onPress={submitQuestionnaire}
                      disabled={qSubmitting}
                    >
                      <Text style={styles.submitBtnText}>{qSubmitting ? 'Submitting…' : 'Submit'}</Text>
                    </TouchableOpacity>
                  </View>
                ) : activeDoc.form_template.document_content ? (
                  <>
                    <View style={styles.docHeader}>
                      <Text style={styles.docTitle}>{activeDoc.form_template.title}</Text>
                      <Text style={styles.docMeta}>
                        {new Date(activeDoc.assigned_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                      </Text>
                    </View>
                    <Text style={styles.docBody}>
                      {substituteVars(activeDoc.form_template.document_content, clientName)}
                    </Text>

                    <View style={styles.signatureSection}>
                      <Text style={styles.sigSectionTitle}>Client signature</Text>
                      <Text style={styles.sigSectionSub}>
                        By signing you confirm you have read and agree to the terms above.
                      </Text>

                      {existingSigUrl ? (
                        <View style={styles.savedSigWrap}>
                          <Image
                            source={{ uri: existingSigUrl }}
                            style={styles.savedSigImage}
                            resizeMode="contain"
                          />
                          <View style={styles.sigLine} />
                          <View style={styles.savedSigFooter}>
                            <Text style={styles.sigLineLabel}>{clientName}</Text>
                            <TouchableOpacity
                              onPress={() => setShowSigPad(true)}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                              <Text style={styles.clearSigText}>Clear</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : (
                        <>
                          <Text style={styles.sigClientName}>{clientName}</Text>
                          <View style={styles.sigLine} />
                          <Text style={styles.sigLineLabel}>Client name and signature</Text>
                        </>
                      )}

                      <TouchableOpacity
                        style={styles.signBtn}
                        onPress={handleSignBtn}
                        activeOpacity={0.85}
                      >
                        <Text style={styles.signBtnText}>
                          {existingSigUrl ? '✓  Submit signature' : '✍  Sign this document'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </>
                ) : activeDoc.form_template.pdf_url ? (
                  <>
                    <View style={styles.pdfViewerWrap}>
                      <WebView
                        source={{ uri: `https://docs.google.com/gview?embedded=true&url=${encodeURIComponent(activeDoc.form_template.pdf_url)}` }}
                        style={styles.pdfViewer}
                        startInLoadingState
                        renderLoading={() => (
                          <View style={styles.pdfLoading}>
                            <ActivityIndicator color="#f59e0b" />
                            <Text style={styles.pdfLoadingText}>Loading document…</Text>
                          </View>
                        )}
                        javaScriptEnabled
                        originWhitelist={['*']}
                        scalesPageToFit
                      />
                    </View>

                    <View style={styles.signatureSection}>
                      <Text style={styles.sigSectionTitle}>Client signature</Text>
                      <Text style={styles.sigSectionSub}>
                        By signing you confirm you have read and agree to the terms above.
                      </Text>

                      {existingSigUrl ? (
                        <View style={styles.savedSigWrap}>
                          <Image
                            source={{ uri: existingSigUrl }}
                            style={styles.savedSigImage}
                            resizeMode="contain"
                          />
                          <View style={styles.sigLine} />
                          <View style={styles.savedSigFooter}>
                            <Text style={styles.sigLineLabel}>{clientName}</Text>
                            <TouchableOpacity
                              onPress={() => setShowSigPad(true)}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                              <Text style={styles.clearSigText}>Clear</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : (
                        <>
                          <Text style={styles.sigClientName}>{clientName}</Text>
                          <View style={styles.sigLine} />
                          <Text style={styles.sigLineLabel}>Client name and signature</Text>
                        </>
                      )}

                      <TouchableOpacity
                        style={styles.signBtn}
                        onPress={handleSignBtn}
                        activeOpacity={0.85}
                      >
                        <Text style={styles.signBtnText}>
                          {existingSigUrl ? '✓  Submit signature' : '✍  Sign this document'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </>
                ) : (
                  <View style={styles.docEmptyState}>
                    <Text style={styles.docErrorIcon}>⚠️</Text>
                    <Text style={styles.docErrorTitle}>Document unavailable</Text>
                    <Text style={styles.docErrorBody}>
                      This document couldn't be loaded. Your coach may need to re-send it.
                    </Text>
                    <TouchableOpacity
                      style={styles.docErrorBtn}
                      onPress={reportDocError}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.docErrorBtnText}>Notify coach</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </ScrollView>
            </>
          )}

          {showSigPad && (
            <>
              <View style={styles.modalHeader}>
                <TouchableOpacity onPress={() => setShowSigPad(false)} style={styles.modalCloseBtn}>
                  <Text style={styles.modalCloseText}>← Back</Text>
                </TouchableOpacity>
                <Text style={styles.modalTitle}>Sign document</Text>
                <View style={{ width: 60 }} />
              </View>

              <View style={styles.sigPadContainer}>
                <Text style={styles.sigInstruction}>
                  Draw your signature with your finger, then tap Submit.
                </Text>
                <View style={styles.sigCanvas}>
                  <WebView
                    ref={webViewRef}
                    source={{ html: SIG_HTML }}
                    onMessage={handleSignatureMessage}
                    scrollEnabled={false}
                    style={{ flex: 1, backgroundColor: '#0d0d0d' }}
                    javaScriptEnabled
                    originWhitelist={['*']}
                    overScrollMode="never"
                  />
                </View>
                <Text style={styles.sigLegal}>
                  Your electronic signature is legally binding and will be recorded with a timestamp.
                </Text>
              </View>

              {submitting && (
                <View style={styles.submittingOverlay}>
                  <ActivityIndicator color={c.accent} size="large" />
                  <Text style={styles.submittingText}>Submitting…</Text>
                </View>
              )}
            </>
          )}
        </SafeAreaView>
      </Modal>
    </>
  )
}

// ── Styles ────────────────────────────────────────────────────────────────────

function makeStyles(c: BrandColors) {
  return StyleSheet.create({
  container:          { flex: 1, backgroundColor: c.bg },
  header:             {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    paddingHorizontal: 24, paddingTop: 20, paddingBottom: 16,
    borderBottomWidth: 1, borderBottomColor: c.surface3,
  },
  heading:            { fontSize: 22, fontWeight: '700', color: c.textPrimary, letterSpacing: -0.3, textAlign: 'center' },
  headerBadge:        { backgroundColor: c.accentWash, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 3 },
  headerBadgeText:    { fontSize: 11, fontWeight: '700', color: c.accent },
  // Tab toggle
  tabToggleWrap:      { paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.surface3 },
  tabToggle:          { flexDirection: 'row', backgroundColor: c.surface1, borderRadius: 12, padding: 3, gap: 2 },
  tabToggleBtn:       { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10 },
  tabToggleBtnActive: { backgroundColor: c.accent },
  tabToggleText:      { fontSize: 13, fontWeight: '600', color: c.textFaint },
  tabToggleTextActive:{ color: c.onAccent },
  tabToggleDot:       { width: 6, height: 6, borderRadius: 3, backgroundColor: c.onAccent, opacity: 0.85 },

  scroll:             { padding: 24 },
  section:            {},
  sectionLabel:       { fontSize: 11, fontWeight: '700', color: c.textFaint, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 14 },

  // Form cards
  formCard:           {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: c.surface1, borderWidth: 1, borderColor: c.surface3,
    borderRadius: 14, padding: 14, marginBottom: 10, gap: 10,
  },
  formCardLeft:       { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  formCardIcon:       { fontSize: 20 },
  formCardMeta:       { flex: 1 },
  formCardTitle:      { fontSize: 14, fontWeight: '600', color: c.textPrimary, marginBottom: 2 },
  formCardSub:        { fontSize: 12, color: c.textMuted },
  formCardDate:       { color: c.textFaint },
  formCardChevron:    { fontSize: 20, color: c.textFaint },
  sigBadge:           { backgroundColor: 'rgba(168,85,247,0.12)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  sigBadgeText:       { fontSize: 10, fontWeight: '600', color: '#c084fc' },
  reportedCard:       { flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface1, borderWidth: 1, borderColor: c.surface3, borderRadius: 14, padding: 14, marginBottom: 10, gap: 10, opacity: 0.7 },
  reportedBadge:      { backgroundColor: 'rgba(234,179,8,0.1)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  reportedBadgeText:  { fontSize: 10, fontWeight: '600', color: '#ca8a04' },

  // Check-in due flag
  dueFlagCard:        {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: 'rgba(245,158,11,0.08)',
    borderWidth: 1, borderColor: 'rgba(245,158,11,0.35)',
    borderRadius: 14, padding: 14, marginBottom: 20,
  },
  dueFlagIcon:        { width: 40, height: 40, borderRadius: 10, backgroundColor: 'rgba(245,158,11,0.15)', alignItems: 'center', justifyContent: 'center' },
  dueFlagIconText:    { fontSize: 18 },
  dueFlagBody:        { flex: 1 },
  dueFlagTitle:       { fontSize: 14, fontWeight: '700', color: c.accent, marginBottom: 2 },
  dueFlagDate:        { fontSize: 12, color: c.textMuted },
  dueFlagPill:        { backgroundColor: 'rgba(245,158,11,0.18)', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 4 },
  dueFlagPillText:    { fontSize: 10, fontWeight: '700', color: c.accent },

  // Sticky submit footer
  submitFooter:       {
    paddingHorizontal: 24, paddingTop: 12, paddingBottom: 8,
    borderTopWidth: 1, borderTopColor: c.surface3,
    backgroundColor: c.bg,
  },

  // Check-in form
  fieldBlock:         { marginBottom: 20 },
  fieldLabel:         { fontSize: 13, color: c.textSecondary, marginBottom: 8, fontWeight: '500' },
  input:              { backgroundColor: c.surface1, borderWidth: 1, borderColor: c.surface3, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: c.textPrimary },
  inputMultiline:     { minHeight: 100, paddingTop: 12 },
  ratingBlock:        { marginBottom: 20 },
  ratingRow:          { flexDirection: 'row', gap: 8 },
  ratingBtn:          { width: 48, height: 48, borderRadius: 12, borderWidth: 1.5, borderColor: c.surface3, backgroundColor: c.surface1, alignItems: 'center', justifyContent: 'center' },
  ratingBtnActive:    { borderColor: c.accent, backgroundColor: c.accent },
  ratingNum:          { fontSize: 16, fontWeight: '600', color: c.textFaint },
  ratingNumActive:    { color: c.onAccent },
  ratingDesc:         { fontSize: 11, color: c.textMuted, marginTop: 6 },
  errorText:          { fontSize: 13, color: '#f87171', marginBottom: 12 },
  submitBtn:          { backgroundColor: c.accent, borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 8 },
  submitBtnDisabled:  { opacity: 0.5 },
  submitBtnText:      { fontSize: 15, fontWeight: '700', color: c.onAccent },
  successCard:        { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24 },
  successIcon:        { fontSize: 36, color: '#34d399', marginBottom: 12 },
  successTitle:       { fontSize: 18, fontWeight: '700', color: c.textPrimary, marginBottom: 6 },
  successBody:        { fontSize: 14, color: c.textMuted, textAlign: 'center' },
  emptyCard:          { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24 },
  emptyTitle:         { fontSize: 16, fontWeight: '700', color: c.textPrimary, marginBottom: 6 },
  emptyBody:          { fontSize: 14, color: c.textMuted, textAlign: 'center' },
  pastCard:           { backgroundColor: c.surface1, borderWidth: 1, borderColor: c.surface3, borderRadius: 14, padding: 16, marginBottom: 10, gap: 10 },
  pastCardRow:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pastDate:           { fontSize: 13, fontWeight: '600', color: c.textBright },
  pastWeight:         { fontSize: 13, color: c.accent, fontWeight: '600' },
  ratingChips:        { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip:               { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: c.surface3 },
  chipText:           { fontSize: 11, color: c.textMuted },
  pastNotes:          { fontSize: 12, color: c.textFaint, lineHeight: 18 },

  // Document modal
  modalContainer:     { flex: 1, backgroundColor: c.bg },
  modalHeader:        {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16,
    borderBottomWidth: 1, borderBottomColor: c.surface3,
  },
  modalCloseBtn:      { minWidth: 32 },
  modalCloseText:     { fontSize: 14, color: c.textMuted },
  modalTitle:         { fontSize: 16, fontWeight: '600', color: c.textPrimary, flex: 1, textAlign: 'center' },
  docScroll:          { padding: 24, paddingBottom: 60 },
  docHeader:          { marginBottom: 24, paddingBottom: 20, borderBottomWidth: 1, borderBottomColor: c.surface3 },
  docTitle:           { fontSize: 20, fontWeight: '700', color: c.textPrimary, marginBottom: 4 },
  docMeta:            { fontSize: 12, color: c.textMuted },
  docBody:            { fontSize: 13, color: c.textSecondary, lineHeight: 22 },
  pdfViewerWrap:      { height: 480, borderRadius: 12, overflow: 'hidden', marginBottom: 8, backgroundColor: c.surface1 },
  pdfViewer:          { flex: 1 },
  pdfLoading:         { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  pdfLoadingText:     { fontSize: 13, color: c.textMuted, marginTop: 10 },
  docEmptyState:      { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  docErrorIcon:       { fontSize: 36, marginBottom: 16 },
  docErrorTitle:      { fontSize: 17, fontWeight: '600', color: c.textPrimary, marginBottom: 8, textAlign: 'center' },
  docErrorBody:       { fontSize: 14, color: c.textMuted, textAlign: 'center', lineHeight: 20, marginBottom: 28 },
  docErrorBtn:        { backgroundColor: c.surface2, borderWidth: 1, borderColor: c.surface3, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
  docErrorBtnText:    { fontSize: 14, fontWeight: '600', color: c.textPrimary },
  signatureSection:   { marginTop: 32, padding: 20, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.surface3, borderRadius: 14 },
  sigSectionTitle:    { fontSize: 15, fontWeight: '700', color: c.textPrimary, marginBottom: 4 },
  sigSectionSub:      { fontSize: 12, color: c.textMuted, lineHeight: 18, marginBottom: 20 },
  sigClientName:      { fontSize: 16, color: c.textPrimary, marginBottom: 4 },
  sigLine:            { height: 1, backgroundColor: c.surface4, marginBottom: 4 },
  sigLineLabel:       { fontSize: 10, color: c.textFaint, marginBottom: 20 },
  savedSigWrap:       { marginBottom: 20 },
  savedSigImage:      { width: '100%', height: 80, marginBottom: 8 },
  savedSigFooter:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  clearSigText:       { fontSize: 12, color: c.dangerBright, fontWeight: '600' },
  signBtn:            { backgroundColor: c.accent, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  signBtnText:        { fontSize: 15, fontWeight: '700', color: c.onAccent },

  // Questionnaire
  qContainer:       { paddingBottom: 40 },
  qDesc:            { fontSize: 14, color: c.textMuted, marginBottom: 24, lineHeight: 22 },
  qBlock:           { marginBottom: 28 },
  qLabel:           { fontSize: 15, fontWeight: '600', color: c.textPrimary, marginBottom: 12, lineHeight: 22 },
  qScaleRow:        { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  qScaleBtn:        { width: 44, height: 44, borderRadius: 10, borderWidth: 1.5, borderColor: c.surface3, backgroundColor: c.surface1, alignItems: 'center', justifyContent: 'center' },
  qScaleBtnActive:  { borderColor: c.accent, backgroundColor: c.accent },
  qScaleNum:        { fontSize: 15, fontWeight: '600', color: c.textFaint },
  qScaleNumActive:  { color: c.onAccent },
  qScaleLabels:     { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  qScaleLabel:      { fontSize: 11, color: c.textFaint },
  qYesNoRow:        { flexDirection: 'row', gap: 10 },
  qOptionsCol:      { gap: 8 },
  qOption:          { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10, borderWidth: 1.5, borderColor: c.surface3, backgroundColor: c.surface1 },
  qOptionActive:    { borderColor: c.accent, backgroundColor: c.accentWash },
  qOptionText:      { fontSize: 14, color: c.textSecondary },
  qOptionTextActive: { color: c.accent, fontWeight: '600' },

  // Signature pad
  sigPadContainer:    { flex: 1, padding: 24, justifyContent: 'center' },
  sigInstruction:     { fontSize: 14, color: c.textMuted, textAlign: 'center', marginBottom: 20, lineHeight: 22 },
  sigCanvas:          { height: 280, borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: c.surface3 },
  sigLegal:           { fontSize: 11, color: c.textFaint, textAlign: 'center', marginTop: 20, lineHeight: 18 },
  submittingOverlay:  { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center', gap: 16 },
  submittingText:     { fontSize: 14, color: c.textPrimary, fontWeight: '600' },
  })
}
