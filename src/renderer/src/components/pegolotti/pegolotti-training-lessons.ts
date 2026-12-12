import type { Translate } from '@/i18n/use-translate'
import { Activity, Boxes, FileCheck2, ReceiptText, ShoppingBasket, Store } from 'lucide-react'

export function getPegolottiTrainingLessons(t: Translate) {
  return [
    {
      id: 'connection',
      route: 'suppliers',
      icon: Store,
      title: t('pegolotti.desktop.37733fe853de', 'Connect a supplier'),
      steps: [
        'Choisissez un fournisseur ou demandez un connecteur pour un nouveau portail.',
        'Identifiez-vous dans la fenêtre du fournisseur quand la connexion est disponible.',
        'Vérifiez ensuite les données accessibles et l’état du premier relevé.'
      ],
      action: 'Ouvrir les fournisseurs'
    },
    {
      id: 'invoices',
      route: 'invoices',
      icon: ReceiptText,
      title: t('pegolotti.desktop.0e4fd003be71', 'Track and verify invoices'),
      steps: [
        'Filtrez les factures par fournisseur. Si un téléchargement est en cours, suivez les documents récupérés et le total connu.',
        'Ouvrez une facture pour lire le PDF. Le bilan d’analyse indique les lectures partielles et les commandes reconstituées.',
        'Utilisez l’import PDF si le fournisseur propose l’ajout manuel.'
      ],
      action: 'Ouvrir les factures'
    },
    {
      id: 'store',
      route: 'store',
      icon: Boxes,
      title: t('pegolotti.desktop.f0197f3b236d', 'Link a reference to My Store'),
      steps: [
        'Ouvrez un article issu de vos achats ou ajoutez un nouvel article.',
        'Consultez ses références ou cherchez-en une dans le catalogue d’un autre fournisseur.',
        'Vérifiez le produit et le colisage. Confirmez un produit identique, un autre conditionnement ou une alternative.'
      ],
      action: 'Ouvrir Mon magasin'
    },
    {
      id: 'purchase',
      route: 'store',
      icon: ShoppingBasket,
      title: t('pegolotti.desktop.ecc0a1174a44', 'Prepare an order from My Store'),
      steps: [
        'Dans Mon magasin, saisissez les quantités dont vous avez besoin.',
        'Calculez les paniers. Vérifiez les formats et traitez les prix, disponibilités ou conditions à confirmer.',
        'Relisez la répartition avant d’autoriser le remplissage des paniers fournisseur.'
      ],
      action: 'Préparer depuis Mon magasin'
    },
    {
      id: 'conditions',
      route: 'suppliers',
      icon: FileCheck2,
      title: t('pegolotti.desktop.6f2b72e3e7aa', 'Declare my purchase terms'),
      steps: [
        'Dans la fiche du fournisseur, saisissez vos conditions ou importez votre contrat.',
        'Demandez à l’Agent Conditions de préparer le minimum, le franco et les règles de remise.',
        'Relisez la proposition et confirmez les règles à appliquer aux prochains calculs.'
      ],
      action: 'Ouvrir les fournisseurs'
    },
    {
      id: 'activity',
      route: 'overview',
      icon: Activity,
      title: t('pegolotti.desktop.3a92a303ca52', 'Track assistants and their decisions'),
      steps: [
        'Dans Vue d’ensemble, voyez ce qui tourne, ce qui bloque et ce qui attend votre décision.',
        'Ouvrez une demande de l’Agent Produits pour lire son résumé.',
        'Vérifiez le produit et son conditionnement dans Mon magasin, puis acceptez, refusez ou reportez la proposition.'
      ],
      action: 'Ouvrir la vue d’ensemble'
    }
  ] as const
}

export type PegolottiTrainingLesson = ReturnType<typeof getPegolottiTrainingLessons>[number]
