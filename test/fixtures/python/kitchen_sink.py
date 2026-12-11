#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""A program that uses every construct of the Python 3.12 grammar.

It is parsed, never run: the block editor's tests read it to check that every kind of syntax
prints back exactly and has a block.
"""

from __future__ import annotations

import os
import os.path as osp, sys
from . import sibling
from .. import parent as elder
from .package.module import (
    first,
    second as other,  # a trailing comment in a parenthesised import
)
from collections import *

type Pair[K, V] = tuple[K, V]
type Bounded[T: int, *Shape, **Params] = list[T]
type Constrained[T: (int, str)] = T | None

GLOBAL_COUNT: int = 0
x = y = 1
a, b = 1, 2
[c, d] = 3, 4
(e, f) = [5, 6]
first_item, *rest = range(10)
total += 1; total -= 1; total *= 2; total /= 2; total //= 2; total %= 3
total **= 2; total @= m; total &= 1; total |= 2; total ^= 3; total <<= 1; total >>= 1

numbers = [1, 0x1F, 0o17, 0b101, 1_000_000, 3.14, 1e-9, 2.5j, .5, 5.]
strings = ['single', "double", '''triple single''', """triple double""", r"raw\d", b"bytes", rb"raw bytes"]
escapes = "tab\tnewline\n\x41é\N{BULLET}\\"
concatenated = ("one"
                "two" 'three')
formatted = f"{x!r:>{width}.{precision}} {y=} {{literal}} {nested['key']:%Y} {a + b:#x}"
multi_line = f"""
    value: {x
            + y}
"""
literal_values = [None, True, False, ..., not x, -x, +x, ~x]

result = (a + b - c * d / e // f % 2 ** 3 @ m) << 1 >> 2 & 3 | 4 ^ 5
check = a < b <= c > d >= e == f != g and h in i or j not in k and l is m and n is not o
condition = a if b else c
walrus = [y for x in data if (y := f(x)) is not None]
lam = lambda: 0
lam_args = lambda p, q=1, *args, r, s=2, **kwargs: (p, q, args, r, s, kwargs)
lam_positional = lambda p, /, q: p + q
lam_keyword_only = lambda p, *, q: p + q

squares = [n * n for n in range(10) if n % 2 == 0 if n > 2]
pairs = {k: v for k, v in zip(keys, values)}
unique = {n for row in grid for n in row}
lazy = (n for n in range(5))
summed = sum(n for n in range(5))
empty = (), [], {}, set()
digits = {1, 2, 3}
single = (1,)
items = [*first, *second]
merged = {**defaults, "key": "value", **overrides}
sliced = data[1:2], data[::2], data[:-1], data[1:], data[:], data[1, 2], data[..., 0]
called = func(1, *args, key=value, **kwargs)
chained = obj.attr.method()[0].other(lambda: None)
star_tuple = *first, *second
annotated: dict[str, list[int | None]] = {}
optional_list: list[int] | None = None
nested_member: Outer[int].Inner = None
print(*values, sep=", ", end="\n", file=sys.stderr)


@decorator
@decorator.with_arguments(1, key=2)
@(lambda function: function)
def function(
    positional_only, /, standard: int, default=1, *args: str, keyword_only: bool = True, **kwargs
) -> dict[str, int]:
    """A docstring."""
    global GLOBAL_COUNT
    GLOBAL_COUNT += 1

    def inner():
        nonlocal standard
        standard = 2

    if standard > 0:
        pass
    elif standard < 0:
        return None
    else:
        raise ValueError("negative") from None
    for index, value in enumerate(args):
        if index:
            continue
        break
    else:
        pass
    while True:
        break
    else:
        pass
    try:
        risky()
    except ValueError as error:
        raise
    except (TypeError, KeyError):
        pass
    else:
        pass
    finally:
        cleanup()
    try:
        risky()
    except* OSError as group:
        pass
    with open("a") as handle, open("b") as other_handle:
        pass
    with (
        open("a") as first_handle,
        open("b") as second_handle,
    ):
        pass
    assert standard, "standard must be set"
    del kwargs["key"], args
    return {"a": 1}


def generator[T](items: list[T]) -> Iterator[T]:
    yield 1
    yield from items
    received = yield
    return received


async def coroutine(session):
    async with session.get("url") as response:
        await response.text()
    async for chunk in response.content:
        yield chunk
    await asyncio.sleep(0)
    results = [await item async for item in aiter() if await check(item)]


class Base:
    pass


class Derived[T](Base, metaclass=Meta, **options):
    """A class with every kind of member."""

    attribute: int = 0
    __slots__ = ("value",)

    def __init__(self, value: T) -> None:
        super().__init__()
        self.value = value

    @property
    def doubled(self) -> int:
        return self.value * 2

    @staticmethod
    def static() -> None: ...

    @classmethod
    def create(cls) -> "Derived":
        return cls(0)

    async def method(self): return await self.other()


def matching(command):
    match command.split():
        case [action]:
            pass
        case ["go", direction] | ["move", direction]:
            pass
        case ["drop", *objects]:
            pass
        case {"key": value, **rest}:
            pass
        case Point(x=0, y=0) | Point(0, 0):
            pass
        case [Point(x=0, y=0), *_] as points if len(points) > 1:
            pass
        case str() | bytes():
            pass
        case 1 | -1 | 1.5 | 2 + 3j | -2 - 3j | "text" | b"bytes" | None | True | False:
            pass
        case (first, second):
            pass
        case Color.RED:
            pass
        case _:
            pass


if __name__ == "__main__":
    long_expression = 1 + \
        2
    function(1, 2)
pep701_mapping = {"key": 1}
x = 2
same_quotes = f"{pep701_mapping["key"]}"
nested_same_quotes = f"{f"{x}"}"
commented_field = f"{
    x  # a comment inside the replacement field
    + 1
}"
