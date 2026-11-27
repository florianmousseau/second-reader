// Every sentence the tool writes or sends, in French. Written without accents:
// these are the prompts as they have run in production since October 2026.

const LIST = "Reponds en francais, et UNIQUEMENT par une liste numerotee d'objections, une par ligne, la plus grave d'abord, au plus huit. Pas d'introduction ni de conclusion. Si tu n'en as aucune, reponds exactement : Aucune objection.";
const FORM = `${LIST} N'utilise aucun outil et ne lis aucun fichier : tout ce qu'il faut est ci-dessous.`;

const redactionNote = "Les marques [jeton], [email], [telephone], [iban] et [nir] sont des valeurs retirees par l'outil avant l'envoi, pas du code : ne les signale jamais comme non definies ou cassees.";

export default {
	name: 'fr',
	marks: { token: '[jeton]', email: '[email]', iban: '[iban]', phone: '[telephone]', nationalId: '[nir]' },
	redactionNote,
	seenTwice: '[vu par deux avis]',

	cut: (what, sent, total) => `Le ${what} ci-dessous est coupe : ${sent} caracteres sur ${total}. Ne dis rien de ce que tu ne vois pas.`,
	cutNote: (what, sent, total) => `_Coupe : le ${what} est parti jusqu'a ${sent} caracteres sur ${total}._`,

	angles: [
		"Angle de ce passage : ce qui fait perdre de l'argent ou des donnees, ou les expose (calcul faux, ecriture non atomique, securite, droit ou licence).",
		"Angle de ce passage : ce que l'utilisateur ou le visiteur verrait casser (cas limite, erreur avalee, parcours bloque, panne silencieuse, reprise apres echec)."
	],

	page: (url, text) =>
		[
			"Tu es un lecteur neuf : tu n'as jamais vu ce site et personne ne t'en a parle.",
			`On te montre la capture et le texte visible de ${url}. Dis ce qui ne va pas sur quatre points :`,
			"pour qui est cette page, ce qu'on peut y faire, ou un visiteur coince, et quel texte est du blabla qui ne sert pas le visiteur.",
			FORM,
			redactionNote,
			'',
			'--- texte visible ---',
			text
		].join('\n'),

	pr: ({ title, body, url }, diff) =>
		[
			`Voici une pull request (${url}) qui part en production. Une seule question : qu'est-ce qui casse ?`,
			'Bugs, regressions, cas limites oublies, donnees perdues, securite. Pas de style, pas de nommage.',
			FORM,
			redactionNote,
			'',
			`--- titre ---\n${title}`,
			`--- description ---\n${body || '(vide)'}`,
			`--- diff ---\n${diff}`
		].join('\n'),

	outage: ({ healthUrl, health, pageUrl, text, sources }) =>
		[
			`Voici la sonde de sante d'un site (${healthUrl}) : sa reponse publique, puis son code. Et le texte visible de ${pageUrl}, la page d'un parcours de visiteur.`,
			"Une seule question : donne exactement TROIS facons de casser ce parcours qu'un visiteur VERRAIT et que cette sonde laisserait au vert.",
			'Pour chacune, en une ligne : ce qui casse, ce que le visiteur voit, et le controle qui manque a la sonde pour la voir (nomme la partie du code ou du releve).',
			"Une panne que la sonde voit deja ne compte pas : relis son code avant de la proposer. Pas de panne d'hebergeur entier (le site tombe, tout le monde le voit).",
			"Reponds en francais, et UNIQUEMENT par une liste numerotee de trois lignes, la plus probable d'abord. Pas d'introduction ni de conclusion. N'utilise aucun outil et ne lis aucun fichier : tout ce qu'il faut est ci-dessous.",
			redactionNote,
			'',
			`--- reponse de ${healthUrl} ---`,
			health,
			'--- code de la sonde ---',
			sources || '(non fourni : juge sur la reponse seule)',
			`--- texte visible de ${pageUrl} ---`,
			text
		].join('\n'),

	audit: (repo, { since = null, judged = [], priority = '' } = {}) =>
		[
			`Le dossier courant est une copie, en lecture seule, du depot ${repo}. Lis les fichiers dont tu as besoin, n'en modifie aucun.`,
			...(since?.files?.length ? [`Le reste du depot a deja ete audite au commit ${since.commit.slice(0, 12)} et ses constats sont juges. Depuis, ces fichiers ont change : ${since.files.slice(0, 60).join(', ')}${since.files.length > 60 ? ` (et ${since.files.length - 60} autres)` : ''}. Cherche dans ce qu'ils changent et ce qu'ils touchent ; ailleurs, ne signale qu'un defaut grave.`] : []),
			...(judged.length ? ["Ces constats des audits precedents sont deja juges (retenu : a corriger ou corrige ; ecarte : faux ou sans enjeu). Ne les redis pas, ni reformules : ne reviens sur un seul que si le code l'a aggrave, en le disant.", ...judged.map((j) => `- [${j.verdict}] ${j.finding}`)] : []),
			"Une seule question : qu'est-ce qui coutera cher a ce depot dans six mois ?",
			'Cherche : une abstraction mal posee qui forcera a tout reprendre, un chemin critique (argent, donnees, ce que le visiteur lit) sans test, une erreur avalee qui cachera une panne, une regle metier ecrite a deux endroits qui divergeront, une dependance ou une source externe dont la chute casse tout sans bruit, une donnee qui peut se corrompre.',
			...(priority ? [priority] : []),
			"Ne signale PAS ce que l'outillage mesure deja : lint, complexite, code mort, duplication de texte, taux de couverture, versions de dependances. Pas de style, pas de nommage, pas de formatage.",
			"Chaque objection nomme le fichier (et la fonction), dit ce qui coutera et pourquoi, et ce qu'il faudrait changer.",
			LIST,
			redactionNote
		].join('\n'),
	auditAsText: (repo) => `Voici le depot ${repo}, fichier par fichier.`,
	repoSeparator: '--- le depot ---',

	text: ({ recipient, text }) =>
		[
			`Tu es la personne a qui ce message est adresse${recipient ? ` : ${recipient}` : ''}. Tu le recois sur ton telephone, entre deux autres choses, et tu n'as pas le contexte de celui qui l'ecrit.`,
			"Dis ce qui ne va pas, sur six points : ce qu'on te demande de faire (si tu ne le sais pas, dis-le) ; combien de temps il te faut pour le lire en entier ; ce que tu ne comprends pas (un mot, un sigle, une reference) ; ce qui te vexe, te gene, te parait deplace ou sonne comme un ordre ; ce qui sonne comme ecrit par une machine ou par quelqu'un d'autre que celui qui signe ; chaque question dont l'expediteur pouvait trouver la reponse seul (un document qu'il a, une regle publique).",
			FORM,
			redactionNote,
			'',
			'--- le message ---',
			text
		].join('\n'),

	report: {
		title: ({ engine, passes, readers, subject }) => `### Second avis (${engine}${passes > 1 ? `, ${passes} passages` : ''}${readers.length ? `, voix ${readers.join(', ')}` : ''}) - ${subject}`,
		lead: ({ day, count, decider }) => `_${day}, ${count} objection(s). ${decider} decide : chacune est retenue et corrigee, ou ecartee avec la raison._`,
		reply: (decider) => `Reponse de ${decider} : a ecrire`,
		replyPrefix: (decider) => new RegExp(`^Reponse de ${decider.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*`, 'i'),
		none: 'Aucune objection.',
		redacted: (n) => `${n} valeur(s) caviardee(s)`,
		withheld: (files) => `non envoyes : ${files.join(', ')}`,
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
		tally: (group, n) => `${group} : ${n.kept} retenues, ${n.dismissed} ecartees, ${n.open} sans reponse`,
		noReport: 'aucun rapport trouve'
	},

	subject: {
		outage: (healthUrl, pageUrl) => `pannes que ${healthUrl} ne verrait pas sur ${pageUrl}`,
		audit: (repo, copied) => `bilan de code de ${repo} (${copied} fichiers lus)`,
		text: (file, recipient) => `${file}, lu par ${recipient || 'son destinataire'}`
	},

	refusal: ({ code, value }) =>
		({
			unreadable: 'URL illisible',
			protocol: `protocole ${value} refuse`,
			credentials: 'URL avec identifiants',
			'private-host': `hote non public (${value})`,
			'auth-parameter': `parametre d'authentification dans l'URL (${value})`
		})[code],

	message: {
		guard: (reason) => `garde-fou : ${reason}`,
		privateFile: (file) => `garde-fou : ${file} porte des donnees personnelles, il ne part pas`,
		access: (detail) => `second lecteur indisponible : ${detail}`,
		absent: 'codex non installe ici (npm i -g @openai/codex)',
		signedOut: 'codex non connecte (codex login)',
		expired: 'session Codex perimee : refaire `codex login`',
		noFileReader: 'ce lecteur ne lit pas de fichiers, le bilan ne lirait rien (le bac a sable Windows de Codex ne lance aucune commande : le jouer sous Linux ou macOS)',
		dailyLimit: ({ made, limit, day }) => `borne atteinte : ${made}/${limit} appels le ${day}`,
		quotaReached: (detail) => `plafond atteint : ${detail}`,
		quota: ({ read, fiveHours, week, ceiling }) => (read ? `quota ${fiveHours} % sur cinq heures, ${week} % sur la semaine (plafond ${ceiling} %)` : 'quota illisible, seul le compteur du jour borne'),
		quotaUnread: 'quota non lu',
		nothingToReview: (repo) => `${repo} : aucun fichier auditable`,
		status: ({ reader, state, detail, day, made, limit, quota }) => `${reader} : ${state}${detail ? `, ${detail}` : ''}\nappels du ${day} : ${made}/${limit}\n${quota}`,
		usage: {
			all: 'usage : second-reader page <url> | pr <proprietaire/depot> <numero> | outage <url-sante> <url-page> [fichier-de-la-sonde...] | audit <proprietaire/depot> | text <fichier> [qui le recoit...] | status | tally <dossier>',
			pr: 'usage : second-reader pr <proprietaire/depot> <numero>',
			outage: 'usage : second-reader outage <url-sante> <url-page> [fichier-de-la-sonde...]',
			audit: 'usage : second-reader audit <proprietaire/depot>',
			text: 'usage : second-reader text <fichier> [qui le recoit...]',
			tally: 'usage : second-reader tally <dossier>'
		}
	}
};
