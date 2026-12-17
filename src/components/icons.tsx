import { Code, File, FileText, Film, Image as ImageIcon, KeyRound, Music, StickyNote } from "lucide-react";
import type { Kind } from "../lib/api";

export function KindIcon({ kind, size = 18 }: { kind: Kind; size?: number }) {
  const p = { size, strokeWidth: 1.7 };
  switch (kind) {
    case "credential": return <KeyRound {...p} />;
    case "note": return <StickyNote {...p} />;
    case "code": return <Code {...p} />;
    case "image": return <ImageIcon {...p} />;
    case "video": return <Film {...p} />;
    case "audio": return <Music {...p} />;
    case "pdf": case "document": return <FileText {...p} />;
    default: return <File {...p} />;
  }
}

export const KIND_TONE: Record<Kind, string> = {
  credential: "bg-lav text-lav-d",
  note: "bg-sage text-sage-d",
  code: "bg-sky text-sky-d",
  image: "bg-sage text-sage-d",
  video: "bg-lav text-lav-d",
  audio: "bg-sky text-sky-d",
  pdf: "bg-rose text-rose-d",
  document: "bg-sky text-sky-d",
  other: "bg-line text-mute",
};
