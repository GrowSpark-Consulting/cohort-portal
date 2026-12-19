/** Re-mounts on each page change, so the loading screen and the page fade in. */
export default function StaffTemplate({ children }: { children: React.ReactNode }) {
  return <div className="page-fade">{children}</div>;
}
