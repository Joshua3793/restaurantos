import { redirect } from 'next/navigation'

// The Food Safety hub. Temperatures is its first section; until the hub home
// ("Today") is built, the hub opens straight on it.
export default function FoodSafetyPage() {
  redirect('/food-safety/temps')
}
