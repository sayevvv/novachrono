import React from 'react';
import { Composition } from 'remotion';
import { MangaTouchSequence } from './MangaTouchSequence';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="MangaTouchSequence"
      component={MangaTouchSequence}
      durationInFrames={120}
      fps={30}
      width={1360}
      height={916}
    />
  );
};
