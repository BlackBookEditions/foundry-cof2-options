import { MODULE_ID, SETTINGS } from "./module/config/options.mjs"
import {
  isSkillSystemEnabled,
  getSkillsViewModel,
  getSkillPool,
  getSkillPointsSpent,
  getSkillPointsAvailable,
  getSkillCap,
  getCapacityTradesViewModel,
  wireSkillsTab,
  installPeopleBonusFilter,
  installSkillCheckTitle,
  onCreatePath,
  onUpdatePath,
  onDeletePath,
  invalidatePathProfileIndex,
  onCreateProfile,
  onUpdateProfile,
} from "./module/skills.mjs"
import { injectProfileSkills, injectPeopleSkills } from "./module/item-sheets.mjs"

Hooks.once("init", () => {
  console.info("COF2 Options | Initialisation du module...")

  game.settings.register(MODULE_ID, SETTINGS.enableSkillSystem, {
    name: "COF2OPTIONS.settings.enableSkillSystem.name",
    hint: "COF2OPTIONS.settings.enableSkillSystem.hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: true,
  })

  // Ajout de l'onglet « Compétences » avant « Voies & Capacités » (TABS/PARTS ne sont pas figés,
  // c'est la technique standard pour ajouter un onglet à une fiche ApplicationV2 depuis un module tiers).
  if (isSkillSystemEnabled()) {
    const Sheet = game.system?.api?.applications?.CharacterSheet
    const tabs = Sheet?.TABS?.primary?.tabs
    if (tabs && !tabs.some((t) => t.id === "skills")) {
      const idx = tabs.findIndex((t) => t.id === "paths")
      tabs.splice(idx === -1 ? tabs.length : idx, 0, { id: "skills", label: "COF2OPTIONS.sheet.tabs.skills" })
      Sheet.PARTS.skills = { template: "modules/cof2-options/templates/actors/character-skills.hbs" }
    }

    // Le +3 de la capacité de rang 1 des voies de peuple est remplacé par la maîtrise (Atlas p.225)
    installPeopleBonusFilter()
    // Titre « Test d'Acrobaties (AGI) » pour la fenêtre de jet d'un test de compétence
    installSkillCheckTitle()
  }

  Handlebars.registerHelper("cof2OptionsSkills", (actor) => getSkillsViewModel(actor))
  Handlebars.registerHelper("cof2OptionsEconomy", (actor) => ({
    pool: getSkillPool(actor),
    spent: getSkillPointsSpent(actor),
    available: getSkillPointsAvailable(actor),
    cap: getSkillCap(actor),
  }))
  Handlebars.registerHelper("cof2OptionsTrades", (actor) => getCapacityTradesViewModel(actor))

  console.info("COF2 Options | Fin de l'initialisation du module")
})

// Repli si le champ `label` par onglet n'est pas lu par `_prepareTabs()` de Foundry (core, non vérifiable
// depuis ce dépôt) : on ajoute la clé au namespace CO.* du système sans toucher aux traductions existantes.
Hooks.once("i18nInit", () => {
  if (!isSkillSystemEnabled()) return
  foundry.utils.mergeObject(game.i18n.translations, { CO: { sheet: { tabs: { character: { skills: game.i18n.localize("COF2OPTIONS.sheet.tabs.skills") } } } } })
})

// Injection UI : câblage de l'onglet Compétences (classe COCharacterSheet)
Hooks.on("renderCOCharacterSheet", wireSkillsTab)

// Maîtrise hybride (voie hors profil) et maîtrise de peuple (voie de peuple, rang 1)
Hooks.on("createItem", onCreatePath)
Hooks.on("updateItem", onUpdatePath)
Hooks.on("deleteItem", onDeletePath)

// Compétences au choix du joueur sur son profil principal (profil personnalisé, ex. Psionique)
Hooks.on("createItem", onCreateProfile)
Hooks.on("updateItem", onUpdateProfile)

// Index voie → profil des voies hybrides : à reconstruire quand un profil ou une voie du monde change
for (const hook of ["createItem", "updateItem", "deleteItem"]) Hooks.on(hook, invalidatePathProfileIndex)

// Injection UI : compétences maîtrisées réglables sur les fiches profil et voie de peuple (profils hors Livre des règles)
Hooks.on("renderCoProfileSheet", injectProfileSkills)
Hooks.on("renderCoPathSheet", injectPeopleSkills)
