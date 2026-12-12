import { Check, ChevronRight, Plus, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  DEFAULT_LOCAL_ORCA_PROFILE_ID,
  type OrcaProfileSummary
} from '../../../../../shared/orca-profiles/orca-profiles'
import { CompactLabel } from './PegolottiCompactLabel'

type Translate = ReturnType<typeof useTranslate>

function profileLabel(profile: OrcaProfileSummary | undefined, t: Translate): string {
  if (!profile || profile.id === DEFAULT_LOCAL_ORCA_PROFILE_ID) {
    return t('pegolotti.profiles.mainProfile', 'Main profile')
  }
  return profile.name
}

/** Lists the install's profiles and switches between them; a switch relaunches Pegolotti. */
export function PegolottiProfileMenu({ compact }: { compact: boolean }): React.JSX.Element | null {
  // The browser client cannot create or relaunch into another profile.
  return isWebClientLocation() ? null : <ProfileMenu compact={compact} />
}

function ProfileMenu({ compact }: { compact: boolean }): React.JSX.Element {
  const t = useTranslate()
  const profiles = useAppStore((state) => state.orcaProfiles)
  const activeId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const createProfile = useAppStore((state) => state.createLocalOrcaProfile)
  const switchProfile = useAppStore((state) => state.switchOrcaProfile)
  const [target, setTarget] = useState<OrcaProfileSummary | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  // A profile created before a failed switch is reopened on retry, never created twice.
  const [createdId, setCreatedId] = useState<string | null>(null)

  const active = profiles.find((profile) => profile.id === activeId)
  const activeLabel = profileLabel(active, t)
  const menuLabel = t('pegolotti.profiles.menuLabel', 'Profile: {{name}}', { name: activeLabel })

  async function confirmSwitch(): Promise<void> {
    if (!target) {
      return
    }
    setBusy(true)
    const result = await switchProfile(target.id)
    if (result?.status !== 'relaunching') {
      setBusy(false)
      setTarget(null)
    }
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      return
    }
    setBusy(true)
    const profileId = createdId ?? (await createProfile(trimmed))?.id
    if (profileId) {
      setCreatedId(profileId)
    }
    const result = profileId ? await switchProfile(profileId) : null
    if (result?.status !== 'relaunching') {
      setBusy(false)
    }
  }

  const trigger = (
    <DropdownMenuTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        className="pegolotti-navigation-row"
        aria-label={menuLabel}
        disabled={switching}
      >
        <UserRound aria-hidden="true" />
        <span className="pegolotti-navigation-label truncate">{activeLabel}</span>
        <ChevronRight aria-hidden="true" className="pegolotti-navigation-label ml-auto size-3" />
      </Button>
    </DropdownMenuTrigger>
  )

  return (
    <li>
      <DropdownMenu modal={false}>
        <CompactLabel compact={compact} label={menuLabel}>
          {trigger}
        </CompactLabel>
        <DropdownMenuContent side="right" align="end" sideOffset={8} className="min-w-56">
          <DropdownMenuLabel>{t('pegolotti.profiles.title', 'Profiles')}</DropdownMenuLabel>
          {profiles.map((profile) => {
            const current = profile.id === activeId
            return (
              <DropdownMenuItem
                key={profile.id}
                aria-current={current ? 'true' : undefined}
                onSelect={() => {
                  if (!current) {
                    setTarget(profile)
                  }
                }}
              >
                <Check aria-hidden="true" className={current ? undefined : 'invisible'} />
                <span className="truncate">{profileLabel(profile, t)}</span>
              </DropdownMenuItem>
            )
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              setName('')
              setCreatedId(null)
              setCreating(true)
            }}
          >
            <Plus aria-hidden="true" />
            {t('pegolotti.profiles.create', 'New profile…')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setTarget(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('pegolotti.profiles.switchTitle', 'Open “{{name}}”?', {
                name: profileLabel(target ?? undefined, t)
              })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'pegolotti.profiles.switchDescription',
                'Pegolotti restarts on this profile. Agents of the current profile stop until you come back to it.'
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => setTarget(null)}>
              {t('pegolotti.profiles.cancel', 'Cancel')}
            </Button>
            <Button disabled={busy} onClick={() => void confirmSwitch()}>
              {t('pegolotti.profiles.switch', 'Switch profile')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={creating}
        onOpenChange={(open) => {
          if (!busy) {
            setCreating(open)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <form className="contents" onSubmit={(event) => void submitCreate(event)}>
            <DialogHeader>
              <DialogTitle>{t('pegolotti.profiles.createTitle', 'New profile')}</DialogTitle>
              <DialogDescription>
                {t(
                  'pegolotti.profiles.createDescription',
                  'A new profile starts with no suppliers, orders or store data. Pegolotti restarts on it and guides its setup.'
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1">
              <Label htmlFor="pegolotti-profile-name">
                {t('pegolotti.profiles.nameLabel', 'Profile name')}
              </Label>
              <Input
                id="pegolotti-profile-name"
                autoFocus
                maxLength={80}
                value={name}
                disabled={createdId !== null}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('pegolotti.profiles.namePlaceholder', 'e.g. Second restaurant')}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setCreating(false)}
              >
                {t('pegolotti.profiles.cancel', 'Cancel')}
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                {t('pegolotti.profiles.createSubmit', 'Create and open')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </li>
  )
}

/** Leaves a profile that is still being set up; nothing runs on it yet, so it switches directly. */
export function PegolottiSetupProfileSwitch(): React.JSX.Element | null {
  const t = useTranslate()
  const profiles = useAppStore((state) => state.orcaProfiles)
  const activeId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const switchProfile = useAppStore((state) => state.switchOrcaProfile)
  const others = profiles.filter((profile) => profile.id !== activeId)
  if (others.length === 0 || isWebClientLocation()) {
    return null
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" disabled={switching}>
          <UserRound aria-hidden="true" />
          {t('pegolotti.profiles.openOther', 'Open another profile')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-56">
        {others.map((profile) => (
          <DropdownMenuItem key={profile.id} onSelect={() => void switchProfile(profile.id)}>
            <span className="truncate">{profileLabel(profile, t)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
