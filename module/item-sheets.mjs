import { MODULE_ID, FLAGS } from "./config/options.mjs"
import { SKILLS } from "./config/skills.mjs"
import { isSkillSystemEnabled, getProfileSkills, getProfileFreeChoice, getPeopleSkillsEntry } from "./skills.mjs"

/**
 * Compétences maîtrisées réglables par le MJ sur la fiche d'un profil, et compétences de peuple sur la
 * fiche d'une voie de peuple : extension pour les profils et peuples absents du Livre des règles (ex.
 * Compagnon), que le module ne peut pas fournir. Les choix sont des flags `cof2-options` de l'item, lus
 * par `getProfileSkills` / `getPeopleSkillsEntry` ; module ou réglage inactif, ils restent sans effet.
 */

/** Modifiable seulement en mode Édition d'une fiche que l'utilisateur peut modifier. */
function canEdit(application) {
  return application.isEditable && application.isEditMode
}

/** Cases des 22 compétences, sans attribut `name` : enregistrées par `setFlag`, hors du `submitOnChange` de co2. */
function skillCheckboxes(selected, editable) {
  // Classe `disabled` (convention co2) plutôt que l'attribut, cf. onglet Compétences
  const disabled = editable ? "" : ' class="disabled"'
  return Object.keys(SKILLS)
    .map(
      (id) =>
        `<label class="cof2-item-skill"><input type="checkbox" data-skill-id="${id}"${selected.includes(id) ? " checked" : ""}${disabled} /> ${game.i18n.localize(`COF2OPTIONS.skills.${id}`)}</label>`,
    )
    .join("")
}

/** Enregistre la liste des cases cochées dans le flag `flagKey` de l'item. */
function wireSkillCheckboxes(container, item, flagKey, editable) {
  const checkboxes = Array.from(container.querySelectorAll("input[data-skill-id]"))
  checkboxes.forEach((el) =>
    el.addEventListener("change", (event) => {
      event.stopPropagation()
      if (!editable) {
        el.checked = !el.checked
        return
      }
      item.setFlag(
        MODULE_ID,
        flagKey,
        checkboxes.filter((c) => c.checked).map((c) => c.dataset.skillId),
      )
    }),
  )
}

/** Champ « Compétences au choix du joueur » (nombre), libellé et aide sous `COF2OPTIONS.item.<i18nGroup>`. */
function freeChoiceField(i18nGroup, value, editable) {
  return `<div class="form-group">
    <label data-tooltip="${game.i18n.localize(`COF2OPTIONS.item.${i18nGroup}.freeChoiceHint`)}">${game.i18n.localize(`COF2OPTIONS.item.${i18nGroup}.freeChoice`)}</label>
    <div class="form-fields">
      <input type="number" class="cof2-free-choice" value="${value}" min="0" max="${Object.keys(SKILLS).length}" step="1"${editable ? "" : " disabled"} />
    </div>
  </div>`
}

/** Enregistre le nombre de compétences au choix dans le flag `flagKey` de l'item. */
function wireFreeChoiceField(container, item, flagKey) {
  container.querySelector(".cof2-free-choice").addEventListener("change", (event) => {
    event.stopPropagation()
    const value = Math.max(0, Math.trunc(Number(event.currentTarget.value) || 0))
    item.setFlag(MODULE_ID, flagKey, value)
  })
}

/**
 * Grille des colonnes de l'onglet Détails (`.half-panel` : 3 colonnes pour un profil, 2 pour une voie).
 * Le bloc y est ajouté sur une ligne pleine largeur, sous les colonnes, pour ne pas élargir l'une d'elles
 * et repousser l'équipement du profil hors de la fiche.
 */
function getSkillsPanel(element) {
  return element.querySelector('.tab[data-tab="details"] > section.half-panel')
}

/** Hook `renderCoProfileSheet` : bloc « Compétences maîtrisées » sous les colonnes de l'onglet Détails. */
export function injectProfileSkills(application, element) {
  if (!isSkillSystemEnabled()) return
  const item = application.document
  if (item?.type !== "profile" || element.querySelector(".cof2-item-skills")) return
  const panel = getSkillsPanel(element)
  if (!panel) return

  const editable = canEdit(application)
  // Cases cochées = liste appliquée, celle du Livre des règles tant que le MJ n'a rien réglé
  const selected = getProfileSkills(item)
  panel.insertAdjacentHTML(
    "beforeend",
    `<div class="cof2-item-skills">
      <h4 class="form-header" data-tooltip="${game.i18n.localize("COF2OPTIONS.item.profileSkills.hint")}">${game.i18n.localize("COF2OPTIONS.item.profileSkills.title")}</h4>
      <div class="cof2-item-skills-grid">${skillCheckboxes(selected, editable)}</div>
      ${freeChoiceField("profileSkills", getProfileFreeChoice(item), editable)}
    </div>`,
  )
  const container = panel.querySelector(".cof2-item-skills")
  wireSkillCheckboxes(container, item, FLAGS.masteredSkills, editable)
  wireFreeChoiceField(container, item, FLAGS.profileFreeChoice)
}

/** Hook `renderCoPathSheet` : bloc « Compétences de peuple » d'une voie de peuple, sous les colonnes de l'onglet Détails. */
export function injectPeopleSkills(application, element) {
  if (!isSkillSystemEnabled()) return
  const item = application.document
  if (item?.type !== "path" || item.system.subtype !== "people" || element.querySelector(".cof2-item-skills")) return
  const panel = getSkillsPanel(element)
  if (!panel) return

  const editable = canEdit(application)
  const entry = getPeopleSkillsEntry(item)
  const selected = entry?.skills ?? []
  const freeChoice = entry?.freeChoice ?? 0
  panel.insertAdjacentHTML(
    "beforeend",
    `<div class="cof2-item-skills">
      <h4 class="form-header" data-tooltip="${game.i18n.localize("COF2OPTIONS.item.peopleSkills.hint")}">${game.i18n.localize("COF2OPTIONS.item.peopleSkills.title")}</h4>
      <div class="cof2-item-skills-grid">${skillCheckboxes(selected, editable)}</div>
      ${freeChoiceField("peopleSkills", freeChoice, editable)}
    </div>`,
  )
  const container = panel.querySelector(".cof2-item-skills")
  wireSkillCheckboxes(container, item, FLAGS.peopleSkills, editable)
  wireFreeChoiceField(container, item, FLAGS.peopleFreeChoice)
}
