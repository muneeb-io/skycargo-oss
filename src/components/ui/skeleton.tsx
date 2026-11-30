import { cn } from "@/lib/utils"

// Loading placeholder. Intentionally STATIC (no pulse shimmer): the design
// system forbids looping animations; the shape alone communicates
// "content is loading" and disappears on state change.
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("bg-accent rounded-md", className)}
      {...props}
    />
  )
}

export { Skeleton }
