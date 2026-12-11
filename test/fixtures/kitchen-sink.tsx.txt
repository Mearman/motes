/** JSX. */
const el = <div className="c" {...props} key={k}>text {expr} <></> <Comp<T> a={1}>{children}</Comp></div>;
const spaced = <ul>
  <li />
  <li> </li>
</ul>;
const frag = <><A b="1" c={2} d /></>;
const nsx = <svg:rect xlink:href="u" />;
const member = <Foo.Bar>&amp; text &#169;</Foo.Bar>;
const gen = <T,>(x: T) => <Comp<T> value={x} />;
export {};
