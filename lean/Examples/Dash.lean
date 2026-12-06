import Usl.Export

namespace Demo

def canDash (grounded : Bool) : Bool := grounded

theorem dash_requires_ground (grounded : Bool) : canDash grounded = true → grounded = true := by
  intro h
  exact h

-- The fixture clause is a necessary condition. The ready case prevents a vacuous model.
example : ∀ g : Bool, canDash g = true → g = true := dash_requires_ground
example : canDash true = true ∧ canDash false = false := by decide

end Demo

#usl_export [Demo.canDash, Demo.dash_requires_ground]
