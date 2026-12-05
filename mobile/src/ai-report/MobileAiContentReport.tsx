import { useEffect, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { TextField } from '../components/composer-input/TextField'
import { MobileSwitch } from '../components/controls/MobileSwitch'
import { SheetPrimaryButton } from '../components/sheets/SheetPrimaryButton'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { colors, feedback, spacing, typography } from '../theme/mobile-theme'
import { themedStyleSheet } from '../theme/themed-styles'
import { useMobileColorScheme } from '../theme/use-mobile-color-scheme'
import type { AiContentReportResult } from './ai-report-result'
import { useAiContentReport } from '../platform/ai-report/use-ai-content-report'

export function MobileAiContentReport({ onClose }: { onClose: () => void }) {
  useMobileColorScheme()
  const t = useMobileTranslation()
  const submitAiContentReport = useAiContentReport()
  const [description, setDescription] = useState('')
  const [excerpt, setExcerpt] = useState('')
  const [includeExcerpt, setIncludeExcerpt] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<AiContentReportResult | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function submit() {
    if (request.current) {
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setResult(null)
    try {
      const submitted = await submitAiContentReport(
        { description, excerpt, includeExcerpt },
        controller.signal
      )
      if (!controller.signal.aborted) {
        setResult(submitted)
      }
    } finally {
      request.current = null
      setBusy(false)
    }
  }

  const error =
    result?.ok === false
      ? result.reason === 'invalid'
        ? t(
            'aiReport.invalid',
            'Enter a description of 1–1,000 characters and an optional excerpt of up to 1,000 characters.'
          )
        : result.reason === 'rate_limited'
          ? t('aiReport.rateLimited', 'Too many reports. Try again later.')
          : result.reason === 'unavailable'
            ? t('aiReport.unavailable', 'Reporting is temporarily unavailable. Try again later.')
            : t(
                'aiReport.unconfirmed',
                'The report was not confirmed. Your text remains here; try again.'
              )
      : null

  return (
    <BottomDrawer visible onClose={onClose} contentScrollable>
      <View style={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          {t('aiReport.action', 'Report AI content')}
        </Text>
        {result?.ok ? (
          <Text style={styles.body} selectable accessibilityRole="alert">
            {t('aiReport.received', 'Report received. Reference: {{receiptId}}', {
              receiptId: result.receiptId
            })}
          </Text>
        ) : (
          <>
            <Text style={styles.body}>
              {t(
                'aiReport.disclosure',
                'Syntonomy receives only the description and optional excerpt you choose to send. No conversation or file is attached automatically. Remove personal or confidential information.'
              )}
            </Text>
            <TextField
              label={t('aiReport.description', 'What happened?')}
              accessibilityLabel={t('aiReport.description', 'What happened?')}
              value={description}
              onChangeText={setDescription}
              maxLength={1000}
              multiline
              editable={!busy}
              autoFocus
            />
            <View style={styles.choice}>
              <Text style={styles.choiceLabel}>
                {t('aiReport.includeExcerpt', 'Include an excerpt I choose')}
              </Text>
              <MobileSwitch
                value={includeExcerpt}
                onValueChange={setIncludeExcerpt}
                accessibilityLabel={t('aiReport.includeExcerpt', 'Include an excerpt I choose')}
                disabled={busy}
              />
            </View>
            {includeExcerpt ? (
              <TextField
                label={t('aiReport.excerpt', 'Optional excerpt')}
                accessibilityLabel={t('aiReport.excerpt', 'Optional excerpt')}
                value={excerpt}
                onChangeText={setExcerpt}
                maxLength={1000}
                multiline
                editable={!busy}
              />
            ) : null}
            {error ? (
              <Text style={styles.error} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
            <SheetPrimaryButton
              label={t('aiReport.send', 'Send report')}
              disabled={!description.trim()}
              busy={busy}
              onPress={() => void submit()}
            />
          </>
        )}
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Text style={styles.body}>
            {result?.ok ? t('common.close', 'Close') : t('common.cancel', 'Cancel')}
          </Text>
        </Pressable>
      </View>
    </BottomDrawer>
  )
}

const styles = themedStyleSheet(() => ({
  content: { gap: spacing.md },
  title: { color: colors.textPrimary, fontSize: typography.titleSize, fontWeight: '600' },
  body: { color: colors.textSecondary, fontSize: typography.bodySize },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  choiceLabel: { flex: 1, color: colors.textPrimary, fontSize: typography.bodySize },
  error: { color: colors.statusRed, fontSize: typography.metaSize },
  close: { alignItems: 'center', padding: spacing.md },
  pressed: { opacity: feedback.pressedOpacity }
}))
