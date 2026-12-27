import NextLink from "next/link";
import { forwardRef, type ComponentProps } from "react";

/** Internal link that loads its page only when opened, so lists do not wake the server. */
const Link = forwardRef<HTMLAnchorElement, ComponentProps<typeof NextLink>>(function Link(
  { prefetch = false, ...props },
  ref
) {
  return <NextLink ref={ref} prefetch={prefetch} {...props} />;
});

export default Link;
