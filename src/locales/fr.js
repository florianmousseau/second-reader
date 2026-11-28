// Every sentence the tool writes or sends, in French.

const LIST = "Réponds en français, et UNIQUEMENT par une liste numérotée d'objections, une par ligne, la plus grave d'abord, au plus huit. Pas d'introduction ni de conclusion. Si tu n'en as aucune, réponds exactement : Aucune objection.";
const FORM = `${LIST} N'utilise aucun outil et ne lis aucun fichier : tout ce qu'il faut est ci-dessous.`;

const redactionNote = "Les marques [jeton], [email], [telephone], [iban] et [nir] sont des valeurs retirées par l'outil avant l'envoi, pas du code : ne les signale jamais comme non définies ou cassées.";

export default {
	name: 'fr',
	marks: { token: '[jeton]', email: '[email]', iban: '[iban]', phone: '[telephone]', nationalId: '[nir]' },
	redactionNote,
	seenTwice: '[vu par deux avis]',

	cut: (what, sent, total) => `Ce qui suit est coupé : ${what}, ${sent} caractères sur ${total}. Ne dis rien de ce que tu ne vois pas.`,
	cutNote: (what, sent, total) => `_Coupé : ${what}, ${sent} caractères envoyés sur ${total}._`,
	capped: (what, max) => `Ce qui suit est coupé avant lecture : ${what}, ${max} premiers caractères seulement. Ne dis rien de ce que tu ne vois pas.`,
	cappedNote: (what, max) => `_Coupé avant lecture : ${what}, ${max} premiers caractères seulement._`,
	what: { pageText: 'le texte de la page', diff: 'le diff', probeAnswer: 'la réponse de la sonde', probeCode: 'le code de la sonde', message: 'le message' },

	angles: [
		"Angle de ce passage : ce qui fait perdre de l'argent ou des données, ou les expose (calcul faux, écriture non atomique, sécurité, droit ou licence).",
		"Angle de ce passage : ce que l'utilisateur ou le visiteur verrait casser (cas limite, erreur avalée, parcours bloqué, panne silencieuse, reprise après échec)."
	],

	page: (url, text) =>
		[
			"Tu es un lecteur neuf : tu n'as jamais vu ce site et personne ne t'en a parlé.",
			`On te montre la capture et le texte visible de ${url}. Dis ce qui ne va pas sur quatre points :`,
			"pour qui est cette page, ce qu'on peut y faire, où un visiteur coince, et quel texte est du blabla qui ne sert pas le visiteur.",
			FORM,
			redactionNote,
			'',
			'--- texte visible ---',
			text
		].join('\n'),

	pr: ({ title, body, url }, diff) =>
		[
			`Voici une pull request (${url}) qui part en production. Une seule question : qu'est-ce qui casse ?`,
			'Bugs, régressions, cas limites oubliés, données perdues, sécurité. Pas de style, pas de nommage.',
			FORM,
			redactionNote,
			'',
			`--- titre ---\n${title}`,
			`--- description ---\n${body || '(vide)'}`,
			`--- diff ---\n${diff}`
		].join('\n'),

	outage: ({ healthUrl, health, pageUrl, text, sources }) =>
		[
			`Voici la sonde de santé d'un site (${healthUrl}) : sa réponse publique, puis son code. Et le texte visible de ${pageUrl}, la page d'un parcours de visiteur.`,
			"Une seule question : donne exactement TROIS façons de casser ce parcours qu'un visiteur VERRAIT et que cette sonde laisserait au vert.",
			'Pour chacune, en une ligne : ce qui casse, ce que le visiteur voit, et le contrôle qui manque à la sonde pour la voir (nomme la partie du code ou du relevé).',
			"Une panne que la sonde voit déjà ne compte pas : relis son code avant de la proposer. Pas de panne d'hébergeur entier (le site tombe, tout le monde le voit).",
			"Réponds en français, et UNIQUEMENT par une liste numérotée de trois lignes, la plus probable d'abord. Pas d'introduction ni de conclusion. N'utilise aucun outil et ne lis aucun fichier : tout ce qu'il faut est ci-dessous.",
			redactionNote,
			'',
			`--- réponse de ${healthUrl} ---`,
			health,
			'--- code de la sonde ---',
			sources || '(non fourni : juge sur la réponse seule)',
			`--- texte visible de ${pageUrl} ---`,
			text
		].join('\n'),

	audit: (repo, { since = null, judged = [], priority = '' } = {}) =>
		[
			`Le dossier courant est une copie, en lecture seule, du dépôt ${repo}. Lis les fichiers dont tu as besoin, n'en modifie aucun.`,
			...(since?.files?.length ? [`Le reste du dépôt a déjà été audité au commit ${since.commit.slice(0, 12)} et ses constats sont jugés. Depuis, ces fichiers ont changé : ${since.files.slice(0, 60).join(', ')}${since.files.length > 60 ? ` (et ${since.files.length - 60} autres)` : ''}. Cherche dans ce qu'ils changent et ce qu'ils touchent ; ailleurs, ne signale qu'un défaut grave.`] : []),
			...(judged.length ? ["Ces constats des audits précédents sont déjà jugés (retenu : à corriger ou corrigé ; écarté : faux ou sans enjeu). Ne les redis pas, ni reformulés : ne reviens sur un seul que si le code l'a aggravé, en le disant.", ...judged.map((j) => `- [${j.verdict}] ${j.finding}`)] : []),
			"Une seule question : qu'est-ce qui coûtera cher à ce dépôt dans six mois ?",
			'Cherche : une abstraction mal posée qui forcera à tout reprendre, un chemin critique (argent, données, ce que le visiteur lit) sans test, une erreur avalée qui cachera une panne, une règle métier écrite à deux endroits qui divergeront, une dépendance ou une source externe dont la chute casse tout sans bruit, une donnée qui peut se corrompre.',
			...(priority ? [priority] : []),
			"Ne signale PAS ce que l'outillage mesure déjà : lint, complexité, code mort, duplication de texte, taux de couverture, versions de dépendances. Pas de style, pas de nommage, pas de formatage.",
			"Chaque objection nomme le fichier (et la fonction), dit ce qui coûtera et pourquoi, et ce qu'il faudrait changer.",
			LIST,
			redactionNote
		].join('\n'),
	auditAsText: (repo) => `Voici le dépôt ${repo}, fichier par fichier.`,
	repoSeparator: '--- le dépôt ---',

	text: ({ recipient, text }) =>
		[
			`Tu es la personne à qui ce message est adressé${recipient ? ` : ${recipient}` : ''}. Tu le reçois sur ton téléphone, entre deux autres choses, et tu n'as pas le contexte de celui qui l'écrit.`,
			"Dis ce qui ne va pas, sur six points : ce qu'on te demande de faire (si tu ne le sais pas, dis-le) ; combien de temps il te faut pour le lire en entier ; ce que tu ne comprends pas (un mot, un sigle, une référence) ; ce qui te vexe, te gêne, te paraît déplacé ou sonne comme un ordre ; ce qui sonne comme écrit par une machine ou par quelqu'un d'autre que celui qui signe ; chaque question dont l'expéditeur pouvait trouver la réponse seul (un document qu'il a, une règle publique).",
			FORM,
			redactionNote,
			'',
			'--- le message ---',
			text
		].join('\n'),

	report: {
		title: ({ engine, passes, readers, subject }) => `### Second avis (${engine}${passes > 1 ? `, ${passes} passages` : ''}${readers.length ? `, voix ${readers.join(', ')}` : ''}) - ${subject}`,
		lead: ({ day, count, decider }) => `_${day}, ${count} objection${count > 1 ? 's' : ''}. ${decider} décide : chacune est retenue et corrigée, ou écartée avec la raison._`,
		reply: (decider) => `Réponse de ${decider} : à écrire`,
		// Older reports were written without accents: both forms are read.
		replyPrefix: (decider) => new RegExp(`^R[eé]ponse de ${decider.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*`, 'i'),
		none: 'Aucune objection.',
		redacted: (n) => (n > 1 ? `${n} valeurs caviardées` : `${n} valeur caviardée`),
		withheld: (files) => `non envoyés : ${files.join(', ')}`,
		guards: (parts) => `_Garde-fous : ${parts.join(' ; ')}._`,
		silent: (names) => `_Voix muettes : ${names.join(' ; ')}._`,
		twoPasses: /\d passages/,
		kept: /^(retenu|corrig)/,
		dismissed: /^ecart/,
		groups: {
			twice: 'deux passages, vue deux fois',
			reader: (name) => `voix ${name}, vue une fois`,
			once: 'deux passages, vue une fois',
			single: 'un passage'
		},
		tally: (group, n) => `${group} : ${n.kept} retenues, ${n.dismissed} écartées, ${n.open} sans réponse`,
		noReport: 'aucun rapport trouvé'
	},

	subject: {
		outage: (healthUrl, pageUrl) => `pannes que ${healthUrl} ne verrait pas sur ${pageUrl}`,
		audit: (repo, copied) => `bilan de code de ${repo} (${copied} fichiers lus)`,
		text: (file, recipient) => `${file}, lu par ${recipient || 'son destinataire'}`
	},

	refusal: ({ code, value }) =>
		({
			unreadable: 'URL illisible',
			protocol: `protocole ${value} refusé`,
			credentials: 'URL avec identifiants',
			'private-host': `hôte non public (${value})`,
			'auth-parameter': `paramètre d'authentification dans l'URL (${value})`
		})[code],

	message: {
		guard: (reason) => `garde-fou : ${reason}`,
		privateFile: (file) => `garde-fou : ${file} porte des données personnelles, il ne part pas`,
		access: (detail) => `second lecteur indisponible : ${detail}`,
		absent: 'codex non installé ici (npm i -g @openai/codex)',
		signedOut: 'codex non connecté (codex login)',
		expired: 'session Codex périmée : refaire `codex login`',
		noFileReader: 'ce lecteur ne lit pas de fichiers, le bilan ne lirait rien (le bac à sable Windows de Codex ne lance aucune commande : le jouer sous Linux ou macOS)',
		badSecrets: 'secrets() doit rendre une chaîne ou un tableau de chaînes',
		dailyLimit: ({ made, limit, day }) => `borne atteinte : ${made}/${limit} appels le ${day}`,
		quotaReached: (detail) => `plafond atteint : ${detail}`,
		quota: ({ read, fiveHours, week, ceiling }) => (read ? `quota ${fiveHours} % sur cinq heures, ${week} % sur la semaine (plafond ${ceiling} %)` : 'quota illisible, seul le compteur du jour borne'),
		quotaUnread: 'quota non lu',
		nothingToReview: (repo) => `${repo} : aucun fichier auditable`,
		status: ({ reader, state, detail, day, made, limit, quota }) => `${reader} : ${state}${detail ? `, ${detail}` : ''}\nappels du ${day} : ${made}/${limit}\n${quota}`,
		usage: {
			all: 'usage : second-reader page <url> | pr <propriétaire/dépôt> <numéro> | outage <url-santé> <url-page> [fichier-de-la-sonde...] | audit <propriétaire/dépôt> | text <fichier> [qui le reçoit...] | status | tally <dossier>',
			pr: 'usage : second-reader pr <propriétaire/dépôt> <numéro>',
			outage: 'usage : second-reader outage <url-santé> <url-page> [fichier-de-la-sonde...]',
			audit: 'usage : second-reader audit <propriétaire/dépôt>',
			text: 'usage : second-reader text <fichier> [qui le reçoit...]',
			tally: 'usage : second-reader tally <dossier>'
		}
	}
};
