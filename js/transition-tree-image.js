import { esc } from './utils.js';

function wrapLabel(text) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let line = '';
    for (const word of words) {
        for (const part of word.match(/.{1,24}/gu) || ['']) {
            if (line && Array.from(`${line} ${part}`).length > 24) {
                lines.push(line);
                line = '';
            }
            line = line ? `${line} ${part}` : part;
        }
    }
    if (line) lines.push(line);
    return lines;
}

export function createTransitionTreeSvg(root, tree) {
    const heights = [];
    function measure(entity, children, depth) {
        const name = wrapLabel(entity.name);
        const artist = entity.artist ? wrapLabel(entity.artist) : [];
        heights[depth] = Math.max(heights[depth] || 0, 42 + (name.length + artist.length + (depth ? 2 : 0)) * 18);
        const branches = children.map(child => measure(child, child.children, depth + 1));
        return { entity, name, artist, depth, children: branches,
            width: Math.max(240, branches.reduce((sum, child) => sum + child.width, 0)) };
    }
    const layout = measure(root, tree.children, 0);
    const levels = [];
    let height = 24;
    heights.forEach(value => { levels.push(height); height += value + 48; });
    const width = layout.width + 48;
    const shapes = [];
    const edges = [];
    function draw(node, left, parent = null) {
        const x = left + node.width / 2;
        const y = levels[node.depth];
        const nodeHeight = heights[node.depth];
        if (parent) {
            const middle = (parent.bottom + y) / 2;
            edges.push(`<path d="M ${parent.x} ${parent.bottom} V ${middle} H ${x} V ${y}"/>`);
        }
        const lines = [
            ...node.name.map(text => ({ text, color: '#f5f5f5' })),
            ...node.artist.map(text => ({ text, color: '#b3b3b3' })),
            ...(node.depth ? [{ text: '', color: '#1db954' },
                { text: `${node.entity.pct}% - ${node.entity.count} ${node.entity.count === 1 ? 'change' : 'changes'}`, color: '#1db954' }] : [])
        ];
        shapes.push(`<g><title>${esc(node.entity.name)}${node.entity.artist ? ` - ${esc(node.entity.artist)}` : ''}</title>
            <rect x="${x - 110}" y="${y}" width="220" height="${nodeHeight}" rx="10" fill="#282828" stroke="#1db954"/>
            ${lines.map((line, index) => `<text x="${x}" y="${y + 28 + index * 18}" fill="${line.color}">${esc(line.text)}</text>`).join('')}</g>`);
        let childLeft = left + (node.width - node.children.reduce((sum, child) => sum + child.width, 0)) / 2;
        node.children.forEach(child => {
            draw(child, childLeft, { x, bottom: y + nodeHeight });
            childLeft += child.width;
        });
    }
    draw(layout, 24);
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">
    <title>Transition tree - ${esc(root.name)}</title>
    <rect width="100%" height="100%" fill="#181818"/>
    <g fill="none" stroke="#1db954" stroke-width="1.5">${edges.join('')}</g>
    <g font-family="monospace" font-size="13" text-anchor="middle">${shapes.join('')}</g>
</svg>`;
}
