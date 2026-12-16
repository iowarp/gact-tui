import { ClioLogo } from './clio-mark';

export function ClioEntrance({ size = 64 }: { size?: number }) {
  return <ClioLogo className="clio-mark--entrance self-center" size={size} />;
}
