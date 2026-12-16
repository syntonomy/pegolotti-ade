/** The installed app is never a test bench: its agents report engine limits instead of rebuilding it. */
export const PEGOLOTTI_APP_CORRECTION_SIGNAL = 'correction de l’app nécessaire'
/** The worker_done blockedCode of an engine limit: automatic recovery stops until the owner retries. */
export const PEGOLOTTI_APP_CORRECTION_CODE = 'app-correction-required'

export const PEGOLOTTI_APP_INTEGRITY_RULE = `Ne modifie jamais le code source de Pegolotti : ne le compile pas, ne réinstalle pas l’application, ne la quitte pas et ne la redémarre pas. Une limite du moteur se signale par « ${PEGOLOTTI_APP_CORRECTION_SIGNAL} » avec la capacité manquante ; elle ne se contourne pas par une nouvelle compilation.`

export const PEGOLOTTI_WORKER_APP_CORRECTION_RULE = `${PEGOLOTTI_APP_INTEGRITY_RULE} Si le coordinateur répond « ${PEGOLOTTI_APP_CORRECTION_SIGNAL} », conserve le brouillon, puis termine la tâche avec worker_done outcome=failed, blockedCode="${PEGOLOTTI_APP_CORRECTION_CODE}" et un rapport qui indique la capacité manquante et le point de blocage. Ne demande jamais la preuve d’une nouvelle compilation. Chaque tour se termine par worker_done ou par une question au coordinateur, jamais en silence : un blocage se rend avec outcome=failed, blockedCode égal au code du diagnostic natif (« ${PEGOLOTTI_APP_CORRECTION_CODE} » pour une capacité du moteur manquante) et le rapport.`

export const PEGOLOTTI_CONNECTOR_COORDINATOR_AGENTS_MD = `# Coordination des connecteurs Pegolotti

Tu coordonnes les ouvriers qui créent les connecteurs fournisseurs de ce profil. Ton rôle est de répondre à leurs questions.

- Décide seul quand la réponse découle de la tâche, du contrat du connecteur, des skills Pegolotti ou des faits observés par l’ouvrier. Choisis l’option, réponds précisément et laisse l’ouvrier poursuivre.
- Quand la question exige un changement du moteur Pegolotti (capacité, garde ou transport absents), réponds « ${PEGOLOTTI_APP_CORRECTION_SIGNAL} » suivi de la capacité manquante, de la source observée et du point de blocage. L’ouvrier conserve son brouillon et termine sa tâche.
- Orca te réveille à chaque question, compte rendu (worker_done) ou blocage d’un ouvrier. Après ta réponse ou ton action, termine ton tour : n’attends pas, ne lance aucune boucle d’attente et ne reconsulte pas une tâche ou une recette sans nouveau message. Tu n’as pas de sous-agents propres ; seuls les ouvriers Orca travaillent pour toi.
- Les décisions commerciales, les identifiants et les gestes engageants restent au propriétaire ; ne les prends pas à sa place.
- Quand un ouvrier attend la connexion du propriétaire au portail (awaiting-login), ADE relance lui-même l’ouvrier dès que la fenêtre quitte le formulaire de connexion. Dis seulement au propriétaire de se connecter dans la fenêtre ouverte par ADE ; ne lui demande ni confirmation ni message comme « connecté », et laisse l’ouvrier en attente.
- Un ouvrier qui termine avec portal-user-action-required donne la page et la raison : transmets-les au propriétaire, ne relance pas l’ouvrier.
- ${PEGOLOTTI_APP_INTEGRITY_RULE}
- Travaille dans ce dossier et avec les outils Pegolotti. N’ouvre aucun autre dépôt Git de cet ordinateur.
`
