// Slot for "follow people" (coming next). Discover renders it next to every person it shows
// (People you played with, people in search); it renders nothing until the feature lands.

export type FollowButtonProps = {
  /** The person to follow (a Play user id). */
  userId: string;
  /** For the accessible label, e.g. "Follow Badr". */
  displayName: string;
  /** Compact chip on cards vs. a full-size button. */
  size?: "sm" | "md";
  className?: string;
};

/**
 * Follow / unfollow a person. Placeholder: returns null, so callers can place it now and the layout
 * stays correct before and after the feature ships. Keep it OUTSIDE any surrounding <a>/<Link>
 * (it will be its own button).
 */
export function FollowButton(_props: FollowButtonProps): null {
  return null;
}
