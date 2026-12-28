import type { UISlice } from './ui-slice-contract'

/** Reads the pet fields from a persisted UI snapshot, falling back to the pre-rename sidekick keys. */
export function resolvePersistedPetFields(ui: Parameters<UISlice['hydratePersistedUI']>[0]) {
  const customPets = Array.isArray(ui.customPets)
    ? ui.customPets
    : Array.isArray(ui.customSidekicks)
      ? ui.customSidekicks
      : []
  const petId = ui.petId ?? ui.sidekickId
  return { customPets, petId }
}
