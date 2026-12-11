# Code the grammar reads although CPython's compiler rejects it: a starred expression alone in
# parentheses. The block editor keeps it exactly; only running it reports the error.
y = ((*a))
