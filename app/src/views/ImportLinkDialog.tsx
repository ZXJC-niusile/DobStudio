import { useState, type RefObject } from "react";
import { Icon } from "../visuals";

export function ImportLinkDialog({
  dialogRef,
  error,
  onCreate,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  error: string;
  onCreate: (url: string) => Promise<boolean>;
}) {
  const [source, setSource] = useState("");
  const [importing, setImporting] = useState(false);

  return (
    <dialog
      ref={dialogRef}
      className="import-dialog"
      aria-label="从链接导入项目"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (importing || !source.trim()) return;
          setImporting(true);
          void onCreate(source.trim())
            .then((created) => {
              if (created) {
                dialogRef.current?.close();
                setSource("");
              }
            })
            .finally(() => setImporting(false));
        }}
      >
        <div className="dialog-heading">
          <span className="empty-glyph">
            <Icon name="link" size={24} />
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭导入窗口"
            onClick={() => dialogRef.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="eyebrow">IMPORT FROM THE WEB</div>
        <h2>导入视频链接</h2>
        <p className="muted">粘贴视频链接，创建一个新项目。</p>
        <label>
          视频链接
          <input
            autoFocus
            type="url"
            required
            placeholder="https://…"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={importing || !source.trim()}>
          {importing ? "正在创建…" : "创建项目"}
          <Icon name="arrow" />
        </button>
      </form>
    </dialog>
  );
}
