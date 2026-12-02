export type PegolottiWhatsAppStatus =
  | 'disconnected'
  | 'listening'
  | 'working'
  | 'message_failed'
  | 'temporarily_unavailable'
  | 'key_rejected'

export const PEGOLOTTI_WHATSAPP_SETUP_URL = 'https://faq.whatsapp.com/1022679690578731/'

export type PegolottiWhatsAppPersonalStatus = {
  state:
    | 'disconnected'
    | 'connecting'
    | 'pairing'
    | 'connected'
    | 'working'
    | 'unavailable'
    | 'passkey_required'
    | 'error'
  qrDataUrl?: string
}
