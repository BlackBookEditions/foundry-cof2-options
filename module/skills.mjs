import { MODULE_ID, SETTINGS, FLAGS } from "./config/options.mjs"
import { SKILLS } from "./config/skills.mjs"
import { PROFILE_SKILLS, PEOPLE_SKILLS, HYBRID_SKILL_COUNT } from "./config/skill-mastery.mjs"

/**
 * Système de compétences (Atlas d'Osgild, COF2 chapitre 1, p.223-228).
 *
 * Principe : la maîtrise n'est jamais recalculée à partir de zéro, elle est l'union du profil
 * principal de l'acteur (liste complète p.224), des choix hybrides persistés (voies hors profil,
 * p.224) et de la maîtrise de peuple persistée (voie de peuple, p.225). Le bonus investi
 * par compétence, le total de points dépensés, les choix hybrides et la maîtrise de peuple sont
 * stockés en flags `cof2-options`.
 */

// #region État / réglage

export function isSkillSystemEnabled() {
  try {
    return game.settings.get(MODULE_ID, SETTINGS.enableSkillSystem) === true
  } catch (e) {
    return false
  }
}

/** @returns {string|null} Le slug du profil principal de l'acteur (identifiant stable, ex. "guerrier"). */
export function getPrimaryProfileSlug(actor) {
  return actor.system?.profile?.system?.slug ?? null
}

// #endregion

// #region Maîtrise

/** Ne garde que les identifiants de compétence connus (flag saisi à la main ou ancien). */
function knownSkills(list) {
  return Array.isArray(list) ? list.filter((id) => id in SKILLS) : []
}

/**
 * Compétences maîtrisées par un profil : celles cochées par le MJ sur la fiche du profil (flag
 * `masteredSkills`), sinon la liste du Livre des règles (`PROFILE_SKILLS`, par slug). Accepte un item
 * ou une entrée d'index de compendium (`{ flags, system }`).
 * @returns {string[]}
 */
export function getProfileSkills(profile) {
  const custom = knownSkills(profile?.flags?.[MODULE_ID]?.[FLAGS.masteredSkills])
  if (custom.length) return custom
  return PROFILE_SKILLS[profile?.system?.slug]?.full ?? []
}

/** Nombre entier positif d'un flag, 0 sinon. */
function positiveInt(value) {
  return Number.isInteger(value) && value > 0 ? value : 0
}

/** Nombre de compétences maîtrisées au choix du joueur, en plus de `getProfileSkills` (flag `profileFreeChoice`). */
export function getProfileFreeChoice(profile) {
  return positiveInt(profile?.flags?.[MODULE_ID]?.[FLAGS.profileFreeChoice])
}

/**
 * Compétences de peuple d'une voie de peuple : celles réglées par le MJ sur la fiche de la voie (flags
 * `peopleSkills` et `peopleFreeChoice`), sinon la table du Livre des règles (`PEOPLE_SKILLS`, par slug).
 * @returns {{ skills: string[], freeChoice?: number }|null}
 */
export function getPeopleSkillsEntry(path) {
  const flags = path?.flags?.[MODULE_ID] ?? {}
  const skills = knownSkills(flags[FLAGS.peopleSkills])
  const freeChoice = positiveInt(flags[FLAGS.peopleFreeChoice])
  if (skills.length || freeChoice) return { skills, freeChoice }
  return PEOPLE_SKILLS[path?.system?.slug] ?? null
}

/** @returns {Set<string>} L'ensemble des compétences maîtrisées par l'acteur. */
export function getMasteredSkills(actor) {
  const mastered = new Set()
  const profile = actor.system?.profile
  for (const skillId of getProfileSkills(profile)) mastered.add(skillId)
  // Choix du joueur, valable seulement pour le profil sur lequel il a été fait
  const profileChoice = actor.getFlag(MODULE_ID, FLAGS.profileChoice)
  if (profile?.uuid && profileChoice?.profileUuid === profile.uuid) {
    for (const skillId of knownSkills(profileChoice.chosen)) mastered.add(skillId)
  }
  const hybridChoices = actor.getFlag(MODULE_ID, FLAGS.hybridChoices) ?? []
  for (const entry of hybridChoices) {
    for (const skillId of entry.skills ?? []) mastered.add(skillId)
  }
  const peopleGrant = actor.getFlag(MODULE_ID, FLAGS.peopleGrant)
  for (const skillId of peopleGrant?.skills ?? []) mastered.add(skillId)
  return mastered
}

// #endregion

// #region Points de compétence / bonus

/** Plafond de valeur d'une compétence (p.227) : niveau + 5, sans jamais dépasser 15. */
export function getSkillCap(actor) {
  const level = actor.system?.attributes?.level ?? 1
  return Math.min(level + 5, 15)
}

/** Pool de points de compétence : 3 par niveau (niveau 1 inclus, p.225), plus les points des capacités échangées (p.226). */
export function getSkillPool(actor) {
  const level = actor.system?.attributes?.level ?? 1
  return 3 * level + getTradePointsTotal(actor)
}

export function getSkillPointsSpent(actor) {
  return actor.getFlag(MODULE_ID, FLAGS.skillPointsSpent) ?? 0
}

export function getSkillPointsAvailable(actor) {
  return Math.max(getSkillPool(actor) - getSkillPointsSpent(actor), 0)
}

export function getSkillBonus(actor, skillId) {
  return actor.getFlag(MODULE_ID, FLAGS.skills)?.[skillId]?.bonus ?? 0
}

/** Part du bonus obtenue sans dépenser de point (double maîtrise de peuple, p.225) : non remboursable. */
export function getSkillFreeBonus(actor, skillId) {
  return actor.getFlag(MODULE_ID, FLAGS.skills)?.[skillId]?.free ?? 0
}

/** Coût pour augmenter la compétence de +1 : 1 point si maîtrisée, 2 sinon (p.225). */
export function getSkillCost(actor, skillId) {
  return getMasteredSkills(actor).has(skillId) ? 1 : 2
}

export async function increaseSkill(actor, skillId) {
  const cost = getSkillCost(actor, skillId)
  const bonus = getSkillBonus(actor, skillId)
  if (bonus >= getSkillCap(actor)) return
  if (getSkillPointsAvailable(actor) < cost) return
  await actor.update({
    [`flags.${MODULE_ID}.${FLAGS.skills}.${skillId}.bonus`]: bonus + 1,
    [`flags.${MODULE_ID}.${FLAGS.skillPointsSpent}`]: getSkillPointsSpent(actor) + cost,
  })
}

/**
 * Diminue le bonus de +1 et rembourse le coût actuel de la compétence.
 * Limitation documentée (README) : le remboursement utilise le coût ACTUEL (maîtrisée ou non), pas
 * l'historique réel des points dépensés — sans conséquence sauf cas très marginal d'aller-retour de
 * maîtrise entre deux investissements.
 */
export async function decreaseSkill(actor, skillId) {
  const bonus = getSkillBonus(actor, skillId)
  if (bonus <= getSkillFreeBonus(actor, skillId)) return
  const cost = getSkillCost(actor, skillId)
  await actor.update({
    [`flags.${MODULE_ID}.${FLAGS.skills}.${skillId}.bonus`]: bonus - 1,
    [`flags.${MODULE_ID}.${FLAGS.skillPointsSpent}`]: Math.max(getSkillPointsSpent(actor) - cost, 0),
  })
}

/** Modèle d'affichage des 22 compétences pour le template de l'onglet. */
export function getSkillsViewModel(actor) {
  const mastered = getMasteredSkills(actor)
  const cap = getSkillCap(actor)
  const available = getSkillPointsAvailable(actor)
  return Object.entries(SKILLS).map(([id, def]) => {
    const isMastered = mastered.has(id)
    const bonus = getSkillBonus(actor, id)
    const cost = isMastered ? 1 : 2
    return {
      id,
      abilities: def.abilities,
      mastered: isMastered,
      bonus,
      canIncrease: bonus < cap && available >= cost,
      canDecrease: bonus > getSkillFreeBonus(actor, id),
    }
  })
}

// #endregion

// #region Capacités et compétences (p.226)

/** Points de compétence gagnés en renonçant au bonus d'une capacité : 4, ou 5 pour une voie de prestige. */
const TRADE_POINTS = 4
const TRADE_POINTS_PRESTIGE = 5

/** Formule du bonus « rang + 2 » telle que saisie dans les capacités de cof2-base (`2 + @rang`, `@rang + 2`). */
const RANK_BONUS_FORMULA = /^(2\+@rang|@rang\+2)$/

function isRankBonusModifier(modifier) {
  return modifier.subtype === "skill" && RANK_BONUS_FORMULA.test(String(modifier.value ?? "").replace(/\s/g, ""))
}

/** @returns {Item|null} La voie de l'acteur à laquelle appartient la capacité. */
function getCapacityPath(actor, capacity) {
  return actor.items.get(foundry.utils.parseUuid(capacity.system.path ?? "")?.id) ?? null
}

function getTradedCapacityIds(actor) {
  return actor.getFlag(MODULE_ID, FLAGS.capacityTrades) ?? []
}

/**
 * Capacités apprises qui apportent un bonus égal à rang + 2 sur un test de caractéristique : le joueur peut
 * renoncer à ce bonus pour gagner des points de compétence (p.226). Détection automatique par la formule
 * du modifier ; la capacité de rang 1 des voies de peuple est exclue (son bonus est déjà remplacé par la maîtrise).
 */
export function getTradeableCapacities(actor) {
  return actor.items.filter(
    (item) =>
      item.type === "capacity" &&
      item.system.learned &&
      !isPeopleRankOneCapacity(actor, item) &&
      (item.system.actions ?? []).some((action) => (action.modifiers ?? []).some(isRankBonusModifier)),
  )
}

function getTradePoints(actor, capacity) {
  return getCapacityPath(actor, capacity)?.system.subtype === "prestige" ? TRADE_POINTS_PRESTIGE : TRADE_POINTS
}

/** Points gagnés par les capacités échangées encore apprises (une capacité désapprise ou retirée ne compte plus). */
function getTradePointsTotal(actor) {
  const traded = getTradedCapacityIds(actor)
  return getTradeableCapacities(actor)
    .filter((capacity) => traded.includes(capacity.id))
    .reduce((total, capacity) => total + getTradePoints(actor, capacity), 0)
}

/**
 * Échange (ou rend) le bonus d'une capacité contre des points de compétence. Le retour en arrière n'est
 * possible que si les points correspondants n'ont pas été dépensés.
 */
export async function toggleCapacityTrade(actor, capacityId) {
  const capacity = getTradeableCapacities(actor).find((c) => c.id === capacityId)
  if (!capacity) return
  const traded = getTradedCapacityIds(actor)
  if (traded.includes(capacityId)) {
    if (getSkillPointsAvailable(actor) < getTradePoints(actor, capacity)) return
    await actor.setFlag(MODULE_ID, FLAGS.capacityTrades, traded.filter((id) => id !== capacityId))
  } else {
    await actor.setFlag(MODULE_ID, FLAGS.capacityTrades, [...traded, capacityId])
  }
}

/** Modèle d'affichage des capacités échangeables pour le template de l'onglet. */
export function getCapacityTradesViewModel(actor) {
  const traded = getTradedCapacityIds(actor)
  const available = getSkillPointsAvailable(actor)
  return getTradeableCapacities(actor).map((capacity) => {
    const points = getTradePoints(actor, capacity)
    const isTraded = traded.includes(capacity.id)
    return {
      id: capacity.id,
      name: capacity.name,
      pathName: getCapacityPath(actor, capacity)?.name ?? "",
      points,
      traded: isTraded,
      canToggle: !isTraded || available >= points,
    }
  })
}

// #endregion

// #region Jet de compétence

/**
 * Test de compétence en cours de lancement (`{ title }`), ou null. Renseigné seulement pendant la partie
 * synchrone de `rollSkillCheck` : `rollSkill` lit les bonus (`getSkillBonuses`) puis appelle
 * `COSkillRoll.prompt` avant son premier `await`, la valeur ne déborde donc jamais sur un autre jet.
 */
let currentSkillCheck = null

const VOWELS = "aeiouyàâéèêëïîôùûüAEIOUYÀÂÉÈÊËÏÎÔÙÛÜ"

/**
 * Lance un test de compétence : `1d20 + bonus de compétence + caractéristique`, via le moteur de
 * jet de co2 (`Actor#rollSkill`), qui gère dés bonus/malus, seuil critique et carte de chat.
 * La fenêtre de jet est titrée « Test d'Acrobaties (AGI) » (cf. `installSkillCheckTitle`) et le message
 * de chat porte « Acrobaties (AGI) » via `chatFlavor`.
 *
 * Les bonus permanents des capacités ne s'appliquent qu'aux tests de caractéristique (p.226) : ils sont
 * masqués de la fenêtre de jet (cf. `installPeopleBonusFilter`).
 */
export async function rollSkillCheck(actor, skillId, abilityId) {
  const def = SKILLS[skillId]
  if (!def) return
  const ability = def.abilities.includes(abilityId) ? abilityId : def.abilities[0]
  const bonus = getSkillBonus(actor, skillId)
  // Le malus d'armure AGI est déjà géré par co2 pour skillId === "agi" (systems/co2/module/documents/actor.mjs).
  // La règle Atlas l'étend au CON (p.227), que co2 ne couvre pas nativement : on le complète ici.
  const malus = ability === "con" ? actor.malusFromArmor : 0
  const skillName = game.i18n.localize(`COF2OPTIONS.skills.${skillId}`)
  const chatFlavor = `${skillName} (${game.i18n.localize(`CO.abilities.short.${ability}`)})`
  const preposition = VOWELS.includes(skillName.charAt(0)) ? "d'" : "de "
  currentSkillCheck = { title: `Test ${preposition}${chatFlavor}` }
  try {
    return actor.rollSkill(ability, { bonus, malus, chatFlavor })
  } finally {
    currentSkillCheck = null
  }
}

/**
 * Remplace le titre de la fenêtre de jet de co2 (« Test d'AGIlité », calculé dans `rollSkill` à partir de
 * la caractéristique) par celui de la compétence pendant un test lancé depuis l'onglet Compétences.
 * À appeler au hook `init`, réglage actif.
 */
export function installSkillCheckTitle() {
  const COSkillRoll = game.system.api?.documents?.COSkillRoll
  if (!COSkillRoll) return
  const original = COSkillRoll.prompt
  COSkillRoll.prompt = function (dialogContext, options) {
    if (currentSkillCheck) dialogContext.title = currentSkillCheck.title
    return original.call(this, dialogContext, options)
  }
}

// #endregion

// #region Injection UI

/**
 * Hook `renderCOCharacterSheet` : câble les interactions de l'onglet Compétences (jet, +/-). Les tests
 * de caractéristique de l'en-tête restent disponibles : l'Atlas les conserve (p.226-227).
 * Les boutons +/- et le compteur de points ne sont rendus qu'en mode Édition (`unlocked` du contexte co2).
 */
export function wireSkillsTab(application, element) {
  if (!isSkillSystemEnabled()) return
  const actor = application.document
  if (actor?.type !== "character") return

  const tab = element.querySelector('.tab[data-tab="skills"]')
  if (!tab) return

  tab.querySelectorAll('[data-action="cof2OptionsRollSkill"]').forEach((el) => {
    el.addEventListener("click", (event) => {
      event.preventDefault()
      rollSkillCheck(actor, el.dataset.skillId, el.dataset.ability)
    })
  })
  tab.querySelectorAll('[data-action="cof2OptionsIncreaseSkill"]').forEach((el) => {
    el.addEventListener("click", (event) => {
      event.preventDefault()
      if (application.isEditMode && !el.classList.contains("disabled")) increaseSkill(actor, el.dataset.skillId)
    })
  })
  tab.querySelectorAll('[data-action="cof2OptionsDecreaseSkill"]').forEach((el) => {
    el.addEventListener("click", (event) => {
      event.preventDefault()
      if (application.isEditMode && !el.classList.contains("disabled")) decreaseSkill(actor, el.dataset.skillId)
    })
  })
  tab.querySelectorAll('[data-action="cof2OptionsToggleTrade"]').forEach((el) => {
    // Classe `disabled` (convention co2) plutôt que l'attribut : une case cochée et `:disabled` affiche un
    // pseudo-élément parasite avec le style des cases de co2. La case reste donc activable au clavier.
    el.addEventListener("change", (event) => {
      event.preventDefault()
      if (!application.isEditMode || el.classList.contains("disabled")) {
        el.checked = !el.checked
        return
      }
      toggleCapacityTrade(actor, el.dataset.capacityId)
    })
  })
}

// #endregion

// #region Maîtrise hybride (voie hors profil, p.224)

let pathProfileIndexPromise = null

/**
 * Index inversé voie → profil propriétaire (`{ slug, name, skills }`), construit depuis `ProfileData.paths`.
 * Les clés sont les `system.slug` des voies : `ProfileData.paths` référence les voies du monde ou du
 * compendium, alors que la voie posée sur l'acteur est une copie incorporée (UUID `Actor.x.Item.y`),
 * dont seul le slug permet de retrouver l'original. `skills` tient compte des compétences cochées par le
 * MJ sur le profil (cf. `getProfileSkills`) ; un profil du monde l'emporte sur celui d'un compendium.
 */
async function buildPathProfileIndex() {
  const pathSlugs = new Map() // UUID de voie → slug de voie
  const profiles = [] // { slug, name, skills, paths }

  const collect = (entry) => {
    const system = entry.system
    if (entry.type === "path" && system?.slug) pathSlugs.set(entry.uuid, system.slug)
    else if (entry.type === "profile" && system?.slug) {
      // Profil sans liste mais avec un choix libre : l'hybride choisit parmi toutes les compétences
      let skills = getProfileSkills(entry)
      if (!skills.length && getProfileFreeChoice(entry)) skills = Object.keys(SKILLS)
      profiles.push({ slug: system.slug, name: entry.name, skills, paths: system.paths ?? [] })
    }
  }

  for (const item of game.items) collect(item)

  for (const pack of game.packs.filter((p) => p.documentName === "Item")) {
    let entries
    try {
      entries = await pack.getIndex({ fields: ["type", "system.slug", "system.paths", `flags.${MODULE_ID}`] })
    } catch (e) {
      continue
    }
    for (const entry of entries) collect(entry)
  }

  const index = new Map()
  for (const { paths, ...profile } of profiles) {
    for (const uuid of paths) {
      const pathSlug = pathSlugs.get(uuid)
      if (pathSlug && !index.has(pathSlug)) index.set(pathSlug, profile)
    }
  }
  return index
}

/** Index construit à la demande, puis gardé jusqu'à la modification d'un profil ou d'une voie du monde. */
function getPathProfileIndex() {
  if (!pathProfileIndexPromise) pathProfileIndexPromise = buildPathProfileIndex()
  return pathProfileIndexPromise
}

/** Hooks `createItem` / `updateItem` / `deleteItem` : invalide l'index quand un profil ou une voie du monde change. */
export function invalidatePathProfileIndex(item) {
  if (!item.parent && ["profile", "path"].includes(item.type)) pathProfileIndexPromise = null
}

/** Dialogue générique de choix de compétences (checkboxes, nombre imposé), réutilisé pour le choix
 * hybride (voie hors profil) et le choix libre de l'Humain (« artisanat et une compétence au choix »). */
async function promptSkillChoice({ title, hint, candidates, count }) {
  const options = candidates
    .map((id) => `<label class="cof2-hybrid-option"><input type="checkbox" name="skill" value="${id}" /> ${game.i18n.localize(`COF2OPTIONS.skills.${id}`)}</label>`)
    .join("")

  return foundry.applications.api.DialogV2.wait({
    classes: ["co", "cof2-hybrid-choice-dialog"],
    window: { title },
    // Assez large pour 4 colonnes de compétences (cf. .cof2-hybrid-choice)
    position: { width: 640 },
    content: `
      <p>${hint}</p>
      <div class="form-group cof2-hybrid-choice">${options}</div>`,
    buttons: [
      {
        action: "confirm",
        label: game.i18n.localize("COF2OPTIONS.dialogs.confirm"),
        default: true,
        callback: (event, button) => Array.from(button.form.querySelectorAll('input[name="skill"]:checked')).map((el) => el.value),
      },
      { action: "cancel", label: game.i18n.localize("COF2OPTIONS.dialogs.cancel"), callback: () => null },
    ],
    render: (event, dialog) => {
      const checkboxes = Array.from(dialog.element.querySelectorAll('input[name="skill"]'))
      const enforce = () => {
        const checked = checkboxes.filter((c) => c.checked).length
        checkboxes.forEach((c) => {
          if (!c.checked) c.disabled = checked >= count
        })
      }
      checkboxes.forEach((c) => c.addEventListener("change", enforce))
      enforce()
    },
    rejectClose: false,
    modal: true,
  })
}

/**
 * Hook `createItem` : détecte l'ouverture d'une voie issue d'un autre profil et propose le choix
 * des compétences accordées (p.224 « profil hybride »). Double le bonus déjà investi dans les
 * compétences choisies qui n'étaient pas encore maîtrisées (p.226).
 */
export async function onCreatePath(item, options, userId) {
  if (!isSkillSystemEnabled()) return
  if (game.user.id !== userId) return
  const actor = item.parent
  if (item.type !== "path" || actor?.type !== "character") return

  if (item.system.subtype === "people") {
    await maybeGrantPeopleSkills(actor, item)
    return
  }

  const primarySlug = getPrimaryProfileSlug(actor)
  if (!primarySlug) return

  const index = await getPathProfileIndex()
  const owner = index.get(item.system.slug)
  if (!owner || owner.slug === primarySlug) return

  const existing = actor.getFlag(MODULE_ID, FLAGS.hybridChoices) ?? []
  if (existing.some((e) => e.pathUuid === item.uuid)) return

  const mastered = getMasteredSkills(actor)
  const available = owner.skills.filter((skillId) => !mastered.has(skillId))
  if (available.length === 0) return

  const count = Math.min(HYBRID_SKILL_COUNT, available.length)
  // Nom traduit pour les profils du Livre des règles, nom de l'item pour un profil personnalisé
  const labelKey = `COF2OPTIONS.profiles.${owner.slug}`
  const profileLabel = game.i18n.has(labelKey) ? game.i18n.localize(labelKey) : owner.name
  const chosen = await promptSkillChoice({
    title: game.i18n.localize("COF2OPTIONS.dialogs.hybridChoice.title"),
    hint: game.i18n.format("COF2OPTIONS.dialogs.hybridChoice.hint", { count, profile: profileLabel }),
    candidates: available,
    count,
  })
  if (!chosen?.length) return

  const skills = foundry.utils.deepClone(actor.getFlag(MODULE_ID, FLAGS.skills) ?? {})
  for (const skillId of chosen) {
    const current = skills[skillId]?.bonus ?? 0
    if (current > 0) skills[skillId] = { ...skills[skillId], bonus: current * 2 }
  }

  await actor.update({
    [`flags.${MODULE_ID}.${FLAGS.hybridChoices}`]: [...existing, { pathUuid: item.uuid, profileSlug: owner.slug, skills: chosen }],
    [`flags.${MODULE_ID}.${FLAGS.skills}`]: skills,
  })
}

/** Hook `deleteItem` : retire la maîtrise accordée (hybride ou peuple) si la voie correspondante est supprimée. */
export async function onDeletePath(item, options, userId) {
  if (!isSkillSystemEnabled()) return
  if (game.user.id !== userId) return
  const actor = item.parent
  if (item.type !== "path" || actor?.type !== "character") return

  const updates = {}

  const existing = actor.getFlag(MODULE_ID, FLAGS.hybridChoices) ?? []
  if (existing.some((e) => e.pathUuid === item.uuid)) {
    updates[`flags.${MODULE_ID}.${FLAGS.hybridChoices}`] = existing.filter((e) => e.pathUuid !== item.uuid)
  }

  const peopleGrant = actor.getFlag(MODULE_ID, FLAGS.peopleGrant)
  if (peopleGrant?.pathUuid === item.uuid) {
    updates[`flags.${MODULE_ID}.${FLAGS.peopleGrant}`] = null
  }

  if (Object.keys(updates).length > 0) await actor.update(updates)
}

// #endregion

// #region Choix du joueur sur le profil principal

/**
 * Propose au joueur les compétences au choix de son profil principal (flag `profileFreeChoice` du profil,
 * ex. Psionique) et les enregistre sur l'acteur. Les choix déjà faits pour ce profil sont repris s'ils
 * restent valables et en même nombre ; sinon la fenêtre s'ouvre. Fenêtre fermée : aucun choix enregistré,
 * elle sera reproposée à la prochaine modification du profil.
 */
async function maybeChooseProfileSkills(actor, profile) {
  if (actor.system?.profile?.id !== profile.id) return
  const count = getProfileFreeChoice(profile)
  const fixed = getProfileSkills(profile)
  const current = actor.getFlag(MODULE_ID, FLAGS.profileChoice)
  const previous = current && current.profileUuid === profile.uuid ? knownSkills(current.chosen).filter((id) => !fixed.includes(id)) : []

  if (count === 0) {
    if (current) await actor.update({ [`flags.${MODULE_ID}.${FLAGS.profileChoice}`]: null })
    return
  }
  if (previous.length === count) {
    if (previous.length !== (current.chosen ?? []).length) {
      await actor.update({ [`flags.${MODULE_ID}.${FLAGS.profileChoice}`]: { profileUuid: profile.uuid, chosen: previous } })
    }
    return
  }

  const imposed = fixed.map((id) => game.i18n.localize(`COF2OPTIONS.skills.${id}`)).join(", ")
  const chosen = await promptSkillChoice({
    title: game.i18n.localize("COF2OPTIONS.dialogs.profileChoice.title"),
    hint: imposed
      ? game.i18n.format("COF2OPTIONS.dialogs.profileChoice.hint", { profile: profile.name, skills: imposed, count })
      : game.i18n.format("COF2OPTIONS.dialogs.profileChoice.hintFree", { profile: profile.name, count }),
    candidates: Object.keys(SKILLS).filter((id) => !fixed.includes(id)),
    count,
  })
  await actor.update({ [`flags.${MODULE_ID}.${FLAGS.profileChoice}`]: chosen?.length ? { profileUuid: profile.uuid, chosen } : null })
}

/**
 * Hooks `createItem` / `updateItem` d'un profil de personnage : choix du joueur à l'ajout du profil, et de
 * nouveau quand le MJ modifie les compétences du profil du personnage.
 */
export async function onCreateProfile(item, options, userId) {
  if (!isSkillSystemEnabled()) return
  if (game.user.id !== userId) return
  if (item.type !== "profile" || item.parent?.type !== "character") return
  await maybeChooseProfileSkills(item.parent, item)
}

export async function onUpdateProfile(item, changes, options, userId) {
  if (!isSkillSystemEnabled()) return
  if (game.user.id !== userId) return
  if (item.type !== "profile" || item.parent?.type !== "character") return
  const flagChanges = changes.flags?.[MODULE_ID] ?? {}
  if (![FLAGS.masteredSkills, FLAGS.profileFreeChoice].some((key) => key in flagChanges)) return
  await maybeChooseProfileSkills(item.parent, item)
}

// #endregion

// #region Maîtrise de peuple (voie de peuple, p.225)

/**
 * Octroie la maîtrise de peuple (p.225) une seule fois, dès que la capacité de rang 1 de la voie de
 * peuple est apprise (`path.system.rank >= 1`). Pour l'Humain, propose le choix libre de la seconde
 * compétence. Applique la règle de double maîtrise (profil/hybride + peuple → 2 points de compétence
 * supplémentaires à investir dans la compétence concernée, p.225).
 */
async function maybeGrantPeopleSkills(actor, pathItem, previous = null) {
  if (pathItem.system.subtype !== "people") return
  if (actor.getFlag(MODULE_ID, FLAGS.peopleGrant)) return
  if ((pathItem.system.rank ?? 0) < 1) return

  const pathSlug = pathItem.system.slug
  const entry = getPeopleSkillsEntry(pathItem)
  if (!entry) return

  let skills = [...entry.skills]
  // Choix libres déjà faits (réglage de la voie modifié après coup) : repris s'ils restent valables
  const previousChosen = (previous?.chosen ?? []).filter((id) => !skills.includes(id))
  let chosen = []
  if (entry.freeChoice && previousChosen.length === entry.freeChoice) {
    chosen = previousChosen
    skills.push(...chosen)
  } else if (entry.freeChoice) {
    const imposed = skills.map((id) => game.i18n.localize(`COF2OPTIONS.skills.${id}`)).join(", ")
    const choice = await promptSkillChoice({
      title: game.i18n.localize("COF2OPTIONS.dialogs.peopleChoice.title"),
      hint: imposed
        ? game.i18n.format("COF2OPTIONS.dialogs.peopleChoice.hint", { skills: imposed, count: entry.freeChoice })
        : game.i18n.format("COF2OPTIONS.dialogs.peopleChoice.hintFree", { count: entry.freeChoice }),
      candidates: Object.keys(SKILLS).filter((id) => !skills.includes(id)),
      count: entry.freeChoice,
    })
    if (!choice?.length) return
    chosen = choice
    skills.push(...choice)
  }

  // Double maîtrise (déjà mastered via profil/hybride) : 2 points de compétence supplémentaires
  // obligatoirement investis dans cette compétence, plutôt qu'une maîtrise redondante (p.225).
  // Ces +2 ne sortent pas du pool : ils sont marqués `free` pour ne pas être remboursés par « − ».
  const mastered = getMasteredSkills(actor)
  const skillsFlag = foundry.utils.deepClone(actor.getFlag(MODULE_ID, FLAGS.skills) ?? {})
  for (const skillId of skills) {
    if (mastered.has(skillId)) {
      const current = skillsFlag[skillId] ?? {}
      skillsFlag[skillId] = { ...current, bonus: (current.bonus ?? 0) + 2, free: (current.free ?? 0) + 2 }
    }
  }

  await actor.update({
    [`flags.${MODULE_ID}.${FLAGS.peopleGrant}`]: { pathUuid: pathItem.uuid, slug: pathSlug, skills, chosen },
    [`flags.${MODULE_ID}.${FLAGS.skills}`]: skillsFlag,
  })
}

/**
 * Retire la maîtrise de peuple accordée par la voie, et les +2 de double maîtrise qui l'accompagnaient
 * (part `free` du bonus), pour l'accorder de nouveau d'après le réglage modifié de la voie.
 * @returns {Promise<object|null>} L'ancienne maîtrise de peuple, ou null.
 */
async function revokePeopleGrant(actor, pathItem) {
  const grant = actor.getFlag(MODULE_ID, FLAGS.peopleGrant)
  if (grant?.pathUuid !== pathItem.uuid) return null
  const skillsFlag = foundry.utils.deepClone(actor.getFlag(MODULE_ID, FLAGS.skills) ?? {})
  for (const skillId of grant.skills ?? []) {
    const current = skillsFlag[skillId]
    if (!current?.free) continue
    skillsFlag[skillId] = { ...current, bonus: Math.max((current.bonus ?? 0) - 2, 0), free: current.free - 2 }
  }
  await actor.update({
    [`flags.${MODULE_ID}.${FLAGS.peopleGrant}`]: null,
    [`flags.${MODULE_ID}.${FLAGS.skills}`]: skillsFlag,
  })
  return grant
}

/**
 * Hook `updateItem` : détecte le passage au rang 1 d'une voie de peuple (capacités apprises après coup),
 * et recalcule la maîtrise de peuple quand le MJ modifie les compétences de peuple de la voie du personnage.
 */
export async function onUpdatePath(item, changes, options, userId) {
  if (!isSkillSystemEnabled()) return
  if (game.user.id !== userId) return
  const actor = item.parent
  if (item.type !== "path" || actor?.type !== "character") return
  const flagChanges = changes.flags?.[MODULE_ID] ?? {}
  const reconfigured = [FLAGS.peopleSkills, FLAGS.peopleFreeChoice].some((key) => key in flagChanges)
  const previous = reconfigured ? await revokePeopleGrant(actor, item) : null
  await maybeGrantPeopleSkills(actor, item, previous)
}

// #endregion

// #region Bonus de capacité filtrés (p.225-226)

/** @returns {Item|null} L'item capacité de l'acteur dont provient le modifier, sinon null. */
function getOwnCapacity(actor, modifier) {
  // Modifier → Action → données de la capacité → item capacité. On remonte la chaîne de documents plutôt que
  // `source`, qui peut encore pointer vers le compendium d'origine. Un modifier reçu par effet (CustomEffectData)
  // n'aboutit pas à un item de l'acteur et n'est donc jamais filtré.
  const capacity = modifier.parent?.parent?.parent
  return capacity?.type === "capacity" && capacity.parent === actor ? capacity : null
}

/**
 * La capacité de rang 1 d'une voie de peuple qui a des compétences de peuple (`getPeopleSkillsEntry`) donne la maîtrise de compétences
 * « au lieu d'obtenir un bonus de +3 » (p.225). Ses modifiers de sous-type `skill` (le +3 aux tests de
 * caractéristique, ex. Lumière intérieure : +3 INT et CHA) sont donc ignorés tant que l'option est active.
 * Ses autres effets (vision dans le noir, +1 DEF de l'halfelin…) sont conservés.
 */
function isReplacedPeopleBonus(actor, modifier) {
  const capacity = getOwnCapacity(actor, modifier)
  return !!capacity && isPeopleRankOneCapacity(actor, capacity)
}

function isPeopleRankOneCapacity(actor, capacity) {
  const path = getCapacityPath(actor, capacity)
  if (path?.system.subtype !== "people" || !getPeopleSkillsEntry(path)) return false
  return path.system.capacities.indexOf(capacity.uuid) === 0
}

/** Bonus rang + 2 d'une capacité échangée contre des points de compétence (p.226) : ignoré pour tous les tests. */
function isTradedCapacityBonus(actor, modifier) {
  const capacity = getOwnCapacity(actor, modifier)
  return !!capacity && isRankBonusModifier(modifier) && getTradedCapacityIds(actor).includes(capacity.id)
}

/**
 * Bonus permanent (action non activable) d'une capacité de l'acteur : s'il est conservé, il ne sert « que
 * pour les tests de caractéristique » et ne peut « jamais » servir à un test de compétence (p.226).
 * Les capacités activables (sorts, postures…) et les effets reçus d'autres acteurs restent proposés.
 */
function isCapacityTestBonus(actor, modifier) {
  return !!getOwnCapacity(actor, modifier) && !modifier.parent.properties?.activable
}

/**
 * Filtre `skillModifiers` du modèle de personnage co2, seule source des bonus proposés par la fenêtre de
 * jet (`COActor#getSkillBonuses`) : bonus de peuple remplacés et bonus de capacité échangés pour tous les
 * tests, bonus permanents de capacité en plus pendant un test de compétence. À appeler au hook `init`, réglage actif.
 */
export function installPeopleBonusFilter() {
  const CharacterData = CONFIG.Actor.dataModels?.character
  if (!CharacterData) return
  let proto = CharacterData.prototype
  let descriptor
  while (proto && !(descriptor = Object.getOwnPropertyDescriptor(proto, "skillModifiers"))) proto = Object.getPrototypeOf(proto)
  if (!descriptor?.get) return
  const original = descriptor.get
  Object.defineProperty(CharacterData.prototype, "skillModifiers", {
    configurable: true,
    get() {
      return original
        .call(this)
        .filter(
          (m) => !isReplacedPeopleBonus(this.parent, m) && !isTradedCapacityBonus(this.parent, m) && !(currentSkillCheck && isCapacityTestBonus(this.parent, m)),
        )
    },
  })
}

// #endregion
