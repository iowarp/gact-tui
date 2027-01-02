import { useEffect, useId, useRef, useState } from 'react';
import { CodeBlock, type CustomRendererProps } from 'streamdown';
import { ph, t } from '@lingui/core/macro';
import { useInterfaceScale, useThemeKey } from '../react/theme-values.js';
import { drawDiagram, themedMermaidConfig } from '../a2ui/diagram-drawing.js';
import { parseDiagramSource } from '../a2ui/mermaid-security.js';

interface Drawing {
  /** The theme and source it is of. */
  of: string;
  svg?: string;
  error?: string;
}

/**
 * A `mermaid` block of a document, drawn in the text as a picture is. What cannot be drawn keeps
 * its source, with the reason.
 */
export function DocumentDiagram({ code, language }: CustomRendererProps) {
  const theme = useThemeKey();
  const scale = useInterfaceScale();
  const id = useId().replaceAll(/[^\w-]/gu, '');
  const measure = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState<Drawing>();
  const wanted = `${String(theme)}\n${scale}\n${code}`;
  useEffect(() => {
    let current = true;
    const draw = async (): Promise<Drawing | undefined> => {
      const { source } = parseDiagramSource(code);
      const svg = await drawDiagram(source.trim(), id, themedMermaidConfig(), () =>
        current ? measure.current : null,
      );
      return svg === undefined ? undefined : { of: wanted, svg };
    };
    draw()
      .catch(
        (reason: unknown): Drawing => ({
          of: wanted,
          error:
            (reason instanceof Error ? reason.message : String(reason)).split('\n')[0] ||
            t`Diagram could not be rendered`,
        }),
      )
      .then((made) => {
        if (current && made) setDrawing(made);
      });
    return () => {
      current = false;
    };
  }, [code, id, wanted]);
  const state = drawing?.of !== wanted ? 'pending' : drawing.error ? 'failed' : 'drawn';
  return (
    <figure
      className="my-4"
      data-diagram={state}
      data-diagram-error={state === 'failed' ? drawing?.error : undefined}
    >
      {/* Mermaid measures its text here. */}
      <div aria-hidden="true" className="pointer-events-none invisible absolute" ref={measure} />
      {drawing?.svg ? (
        <div
          aria-label={t`Diagram`}
          className="flex justify-center [&_svg]:h-auto [&_svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: drawing.svg }}
          role="img"
        />
      ) : state === 'failed' ? (
        <>
          <CodeBlock code={code} language={language} />
          <figcaption className="text-meta text-muted-foreground">
            {t`This diagram could not be drawn: ${ph({ reason: drawing?.error ?? '' })}`}
          </figcaption>
        </>
      ) : (
        <div aria-hidden="true" className="h-32 rounded-md bg-muted-foreground/10" />
      )}
    </figure>
  );
}
