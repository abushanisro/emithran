import { withoutClientFilePaths, SERVER_ONLY_FILE_PATH_FIELDS } from './bom-items.dto';

describe('withoutClientFilePaths', () => {
  it('drops every storage path a client sends and keeps the other fields', () => {
    const sent = {
      name: 'Bracket',
      quantity: 2,
      file3dPath: 'other-org/x.stl',
      fileStepPath: 'a',
      file2dPath: 'b',
      fileDxfPath: 'c',
      fileBoardPath: 'd',
    };
    expect(withoutClientFilePaths(sent as never)).toEqual({
      name: 'Bracket',
      quantity: 2,
    });
  });

  it('does not change the object it was given', () => {
    const sent = { file3dPath: 'x' };
    withoutClientFilePaths(sent as never);
    expect(sent.file3dPath).toBe('x');
  });

  it('names the five path fields of the DTO', () => {
    expect([...SERVER_ONLY_FILE_PATH_FIELDS]).toHaveLength(5);
  });
});
