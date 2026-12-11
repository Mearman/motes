import type { Layout } from "./layouts.ts";

/** The hand-designed layouts of Python, by syntax kind name. A body's colon is hidden by the block's shape, which shows the body as a statement input. */
export const PYTHON_LAYOUTS: Readonly<Record<string, Layout>> = {
  assert_statement: {
    hide: [],
    template: "assert condition",
    tooltip: "Stops the program with an error when the condition does not hold.",
  },
  assignment: {
    hide: [],
    template: "name = value",
    tooltip: "Gives a name a value.",
  },
  attribute: {
    hide: [],
    template: "obj.member",
    tooltip: "Reads an attribute of an object.",
  },
  augmented_assignment: {
    hide: [],
    template: "total += value",
    tooltip: "Updates a name with an operator and a value; edit the operator to change it.",
  },
  await: {
    hide: [],
    template: "await value",
    tooltip: "Waits for an awaitable and gives its value.",
  },
  binary_operator: {
    hide: [],
    template: "a + b",
    tooltip: "Combines two values with an operator; edit the operator to change it.",
  },
  boolean_operator: {
    hide: [],
    template: "a and b",
    tooltip: "Combines two conditions with and or or.",
  },
  break_statement: {
    hide: [],
    template: "break",
    tooltip: "Leaves the loop.",
  },
  call: {
    hide: [],
    template: "f()",
    tooltip: "Calls a function with arguments.",
  },
  class_definition: {
    hide: [],
    template: "class Name:\n    pass",
    tooltip: "Defines a class: its attributes and methods.",
  },
  comparison_operator: {
    hide: [],
    template: "a < b",
    tooltip: "Compares values; edit the operator to change it.",
  },
  conditional_expression: {
    hide: [],
    template: "a if condition else b",
    tooltip: "Gives one value when the condition holds, the other when it does not.",
  },
  continue_statement: {
    hide: [],
    template: "continue",
    tooltip: "Starts the next pass of the loop.",
  },
  decorated_definition: {
    hide: [],
    template: "@decorator\ndef name():\n    pass",
    tooltip: "A function or class wrapped by decorators.",
  },
  delete_statement: {
    hide: [],
    template: "del name",
    tooltip: "Removes a name, an item or an attribute.",
  },
  dictionary: {
    hide: [],
    template: "{}",
    tooltip: "A dictionary of keys and values.",
  },
  dictionary_comprehension: {
    hide: [],
    template: "{key: value for key, value in pairs}",
    tooltip: "A dictionary built from each item of an iterable.",
  },
  expression_statement: {
    hide: [],
    template: undefined,
    tooltip: "Evaluates an expression for its effect.",
  },
  for_statement: {
    hide: [],
    template: "for item in items:\n    pass",
    tooltip: "Runs its body once for each item of an iterable, then the else part.",
  },
  function_definition: {
    hide: [],
    template: "def name():\n    pass",
    tooltip: "Defines a named function.",
  },
  generator_expression: {
    hide: [],
    template: "(item for item in items)",
    tooltip: "Gives each item of an iterable lazily, transformed.",
  },
  if_statement: {
    hide: [],
    template: "if condition:\n    pass",
    tooltip: "Runs its body when the condition holds, otherwise the elif and else parts.",
  },
  import_from_statement: {
    hide: [],
    template: "from module import name",
    tooltip: "Imports names from a module.",
  },
  import_statement: {
    hide: [],
    template: "import module",
    tooltip: "Imports a module.",
  },
  lambda: {
    hide: [],
    template: "lambda x: x",
    tooltip: "A function written as parameters, a colon and one expression.",
  },
  list: {
    hide: [],
    template: "[]",
    tooltip: "A list of values.",
  },
  list_comprehension: {
    hide: [],
    template: "[item for item in items]",
    tooltip: "A list built from each item of an iterable.",
  },
  match_statement: {
    hide: [],
    template: "match value:\n    case pattern:\n        pass",
    tooltip: "Runs the case whose pattern matches the value.",
  },
  module: {
    hide: [],
    template: undefined,
    tooltip: "The whole program.",
  },
  named_expression: {
    hide: [],
    template: "(name := value)",
    tooltip: "Gives a name a value inside an expression.",
  },
  not_operator: {
    hide: [],
    template: "not value",
    tooltip: "Negates a condition.",
  },
  pass_statement: {
    hide: [],
    template: "pass",
    tooltip: "Does nothing: a body that has no statements yet.",
  },
  raise_statement: {
    hide: [],
    template: "raise error",
    tooltip: "Raises an exception.",
  },
  return_statement: {
    hide: [],
    template: "return value",
    tooltip: "Ends the function and gives back a value.",
  },
  string: {
    hide: [],
    template: 'f"text {value}"',
    tooltip: "Text, with values written into it when it starts with f.",
  },
  subscript: {
    hide: [],
    template: "items[index]",
    tooltip: "Reads an item of a sequence or a mapping.",
  },
  try_statement: {
    hide: [],
    template: "try:\n    pass\nexcept Exception:\n    pass",
    tooltip: "Runs its body, then the except part that matches an exception raised in it.",
  },
  type_alias_statement: {
    hide: [],
    template: "type Name = int",
    tooltip: "Gives a type a name.",
  },
  unary_operator: {
    hide: [],
    template: "-value",
    tooltip: "Applies a sign or bitwise not to one value.",
  },
  while_statement: {
    hide: [],
    template: "while condition:\n    pass",
    tooltip: "Runs its body while the condition holds.",
  },
  with_statement: {
    hide: [],
    template: "with context as name:\n    pass",
    tooltip: "Runs its body inside a context, which is closed afterwards.",
  },
};
