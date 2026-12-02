# Japanese practice selection

Each activity rating retains its own `ActivityVocab.lastPracticed` timestamp.
Practice selection fills the requested count from these tiers, in order:

1. Weak ratings, never-practiced words, and words last practiced more than two
   calendar months ago.
2. Remaining Good ratings and words last practiced more than one calendar month
   ago.
3. All remaining words.

Words are randomized inside each tier. The next tier is used only when all
available words in the previous tier have been selected. Category, activity,
starred and other existing eligibility filters still apply before prioritizing.
The stored rating, border color and percentage do not change merely because a
word becomes due. Previews do not reset timers; only rated, saved words do.

Month cutoffs compare UTC instants and clamp month-end dates safely. “More than”
is strict: exactly two months old enters tier 2 unless already Weak; exactly one
month old stays in tier 3 unless its rating gives it higher priority. An invalid
historical timestamp is treated as never practiced. This replaces the old
14-day selection rule; it does not rewrite any saved timestamps or ratings.
