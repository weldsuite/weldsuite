import { createReactBlockSpec } from '@blocknote/react';
import { isLiveBlockType, parseLiveBlockRef } from '@weldsuite/app-api-client/schemas/live-blocks';
import { LiveDataBlock } from '@/components/live-blocks/live-data-block';
import { liveSourcePath } from '@/components/live-blocks/sources';
import { getLiveBlockStrings } from '@/components/live-blocks/strings';
import { publicLink } from '@/lib/workspace-url-rewrite';

/**
 * WeldSuite data inside a page: a CRM list, a WeldPanel chart or a live
 * table. The block stores what was inserted (`type`) and a reference to the
 * source (`source`, see `schemas/live-blocks`), never the data or its name:
 * each reader's own access decides what they see.
 */
export const LiveBlock = createReactBlockSpec(
  {
    type: 'live',
    propSchema: {
      type: { default: 'liveTable' },
      source: { default: '' },
    },
    content: 'none',
  },
  {
    render: ({ block, editor }) => {
      const type = isLiveBlockType(block.props.type) ? block.props.type : 'liveTable';
      return (
        // The block's own buttons and links work by themselves: ProseMirror
        // would turn a press into a block selection or a drag.
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions
        <div
          contentEditable={false}
          className="w-full min-w-0"
          onKeyDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <LiveDataBlock
            type={type}
            source={block.props.source}
            onSourceChange={
              editor.isEditable ? (source) => editor.updateBlock(block, { props: { source } }) : undefined
            }
          />
        </div>
      );
    },
    // Copied content and stored HTML carry a link to the source, never what this reader could see in it.
    toExternalHTML: ({ block }) => {
      const type = isLiveBlockType(block.props.type) ? block.props.type : 'liveTable';
      const ref = parseLiveBlockRef(block.props.source);
      if (!ref) return <p />;
      return (
        <p>
          <a href={publicLink(liveSourcePath(ref))}>{getLiveBlockStrings().types[type]}</a>
        </p>
      );
    },
  },
);
