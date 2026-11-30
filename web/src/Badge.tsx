import type { OtherProject } from './alsoProjects';
import { badgeColour, badgeLetters } from './projectBadge';
import styles from './App.module.css';

/** A project's two-letter mark (style.md "Project badge"). Beside its name it is hidden from screen readers; alone (a
 *  tab) it is named by the project. `title`: the tooltip when alone (the name if not given). */
export function Badge({ name, small = false, alone = false, title }: { name: string; small?: boolean; alone?: boolean; title?: string }) {
  return (
    <span
      className={`${styles.badge} ${small ? styles.badgeSmall : ''}`}
      data-badge={badgeColour(name)}
      {...(alone ? { role: 'img', 'aria-label': name, title: title ?? name } : { 'aria-hidden': true })}
    >
      {badgeLetters(name)}
    </span>
  );
}

/** The other projects of a multi-repo run, after its name (api.md §19.7): one badge each, named, its folder as tooltip. */
export function OtherBadges({ projects, small = false }: { projects: readonly OtherProject[]; small?: boolean }) {
  if (projects.length === 0) return null;
  return (
    <span className={styles.otherBadges}>
      {projects.map((p) => <Badge key={p.path} name={p.name} small={small} alone title={p.path} />)}
    </span>
  );
}
