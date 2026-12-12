// Diets and allergies on an event, checked against the menu. The app can read
// allergens off a recipe, so an allergen diet is checked for real; a diet it
// cannot read (vegetarian, vegan) is only checked for "was a dish picked for it".
import { ALLERGENS } from '@/lib/allergens'

export interface DietInput {
  id: string
  label: string
  /** A key from ALLERGENS, or null when the app cannot check this diet. */
  allergenKey: string | null
  count: number
}

export interface DishForDiet {
  id: string
  name: string
  courseId: string
  /** The diet this dish was picked for; null = it is for everyone. */
  dietId: string | null
  /** null = allergens not known (a one-off dish, or its recipe is gone). */
  allergens: string[] | null
}

export type DietState = 'CLEAR' | 'COVERED' | 'PICK_SWAPS' | 'NOTHING_PICKED'

export interface DietCheck {
  dietId: string
  state: DietState
  /** Dishes these guests would be served that contain the allergen. */
  clashes: Array<{ dishId: string; name: string; courseId: string }>
  /** Courses with a clash and no clean dish picked for this diet. */
  uncoveredCourseIds: string[]
}

export const DIET_PRESETS: Array<{ label: string; allergenKey: string | null }> = [
  { label: 'Vegetarian', allergenKey: null },
  { label: 'Vegan', allergenKey: null },
  { label: 'Gluten-free', allergenKey: 'Wheat/Gluten' },
  { label: 'Dairy-free', allergenKey: 'Milk' },
  ...ALLERGENS.map(a => ({ label: `${a.label} allergy`, allergenKey: a.key })),
]

export function checkDiet(diet: DietInput, dishes: DishForDiet[]): DietCheck {
  const out = (state: DietState, clashes: DietCheck['clashes'] = [], uncoveredCourseIds: string[] = []): DietCheck =>
    ({ dietId: diet.id, state, clashes, uncoveredCourseIds })

  if (diet.count <= 0) return out('CLEAR')

  const key = diet.allergenKey
  if (key === null) return out(dishes.some(d => d.dietId === diet.id) ? 'COVERED' : 'NOTHING_PICKED')

  const has = (d: DishForDiet) => d.allergens !== null && d.allergens.includes(key)
  // What these guests would be served: every dish for everyone, plus their own.
  // A dish picked for another diet is not theirs, so it is not a clash.
  const everyoneClashes = dishes.filter(d => d.dietId === null && has(d))
  const ownClashes = dishes.filter(d => d.dietId === diet.id && has(d))
  const clashing = dishes.filter(d => (d.dietId === null || d.dietId === diet.id) && has(d))
  if (clashing.length === 0) return out('CLEAR')

  // A swap only covers a course when we KNOW it is clean.
  const cleanSwapCourses = new Set(dishes.filter(d => d.dietId === diet.id && d.allergens !== null && !has(d)).map(d => d.courseId))
  const uncovered = [...new Set(everyoneClashes.map(d => d.courseId))].filter(c => !cleanSwapCourses.has(c))

  return out(
    uncovered.length === 0 && ownClashes.length === 0 ? 'COVERED' : 'PICK_SWAPS',
    clashing.map(d => ({ dishId: d.id, name: d.name, courseId: d.courseId })),
    uncovered,
  )
}

/** Diets on this event (with at least one guest) that a dish with these allergens clashes with. */
export function dishClashes(allergens: string[] | null, diets: DietInput[]): DietInput[] {
  if (allergens === null) return []
  return diets.filter(d => d.count > 0 && d.allergenKey !== null && allergens.includes(d.allergenKey))
}
