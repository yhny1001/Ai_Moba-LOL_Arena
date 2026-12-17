import {ChampionEmblem} from './WorldsLogos';

const familyMarks: Record<string, string> = {
  'DeepSeek R2': 'V4F', 'Qwen 3.5 Max': 'QW4', 'GLM-5 Pro': 'GLM', 'Doubao Pro': 'SD2',
  'Gemini 4 Ultra': 'GM8', 'Grok 4.7': 'GK3', 'GPT-o3 Pro': 'SOL', 'Claude 4.5 Thk': 'OP5',
};

export function BanMarks({models, size, names = false, color = 'white'}: {
  models: string[]; size: number; names?: boolean; color?: string;
}) {
  return (
    <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: names ? 14 : 4}}>
      {models.map((model) => <div key={model} title={model} aria-label={`Ban: ${model}`}
        style={{display: 'flex', alignItems: 'center', gap: 5}}>
        <div style={{position: 'relative', width: size, height: size, display: 'grid', placeItems: 'center',
          color, background: '#101A35', border: '1px solid rgba(255,255,255,.38)', overflow: 'hidden'}}>
          {familyMarks[model] ? <ChampionEmblem code={familyMarks[model]} width="84%" height="84%"/>
            : <span className="display" style={{fontSize: size * .69}}>{model === 'Yi-Lightning' ? 'Yi' : 'M'}</span>}
          <div style={{position: 'absolute', top: '49%', width: '145%', height: 1,
            background: 'currentColor', transform: 'rotate(-45deg)', boxShadow: '0 1px #081028'}}/>
        </div>
        {names && <span style={{fontSize: 16, fontWeight: 700, whiteSpace: 'nowrap'}}>{model}</span>}
      </div>)}
    </div>
  );
}
