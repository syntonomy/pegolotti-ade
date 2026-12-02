import type { PegolottiSignedReleaseImport } from '../../../../shared/pegolotti-maintenance-validation'

export const releaseRefusal: Record<
  Extract<PegolottiSignedReleaseImport, { status: 'refused' }>['reason'],
  string
> = {
  'publisher-unconfigured': 'La clé publique de publication de Pegolotti doit être configurée.',
  'source-changed': 'La preuve doit correspondre à la dernière mission de cet incident.',
  'version-unknown':
    'La version installée doit provenir d’une compilation identifiable de Pegolotti.',
  'invalid-statement': 'Le rapport de publication signé est illisible.',
  'untrusted-signature': 'La signature ne correspond pas à la clé de publication de Pegolotti.',
  'different-release': 'La publication vise une autre version, mission ou plateforme.',
  'artifact-unavailable': 'Le dossier doit contenir le rapport signé et les deux artefacts.',
  'artifact-mismatch': 'L’empreinte d’un artefact diffère de celle du rapport signé.'
}
