import { clearMock, mockRepo } from '@tufjs/repo-mock';
import assert from 'assert';
import fs from 'fs';
import nock from 'nock';
import os from 'os';
import path from 'path';
import { Updater, UpdaterOptions } from '../src/updater';

afterAll(() => nock.restore());

describe('Updater', () => {
  const baseURL = 'http://localhost:8080';
  const tufCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tufjs-'));

  const target = {
    name: 'foo.txt',
    content: 'hello, world!',
  };

  const options: UpdaterOptions = {
    metadataDir: tufCacheDir,
    targetDir: tufCacheDir,
    metadataBaseUrl: `${baseURL}/metadata`,
    targetBaseUrl: `${baseURL}/targets`,
    config: {
      fetchRetry: 0,
    },
  };

  // create the directory for metadata and targets and copy the root.json
  beforeEach(() => {
    const rootJSON = mockRepo(baseURL, [target]);
    fs.writeFileSync(path.join(tufCacheDir, 'root.json'), rootJSON);
  });

  // remove the directory for metadata and targets
  afterEach(() => {
    clearMock();
    fs.readdirSync(tufCacheDir).forEach((f) =>
      fs.rmSync(path.join(tufCacheDir, f))
    );
  });

  afterAll(() => {
    fs.rmdirSync(tufCacheDir);
  });

  describe('constructor', () => {
    describe('when the trusted root does NOT exist', () => {
      it('throws an error', () => {
        expect(
          () => new Updater({ ...options, metadataDir: 'invalid' })
        ).toThrow('ENOENT: no such file or directory');
      });
    });

    describe('when the trusted root does exist', () => {
      it('does NOT throw an error', () => {
        expect(() => new Updater(options)).not.toThrow();
      });
    });
  });

  describe('#refresh', () => {
    describe('when the repo URL is invalid', () => {
      it('throws an error', async () => {
        const updater = new Updater({
          ...options,
          metadataBaseUrl: 'invalid url',
        });
        await expect(updater.refresh()).rejects.toThrow('Invalid URL');
      });
    });

    describe('when the repo URL is valid', () => {
      it('resolves with no error', async () => {
        const updater = new Updater(options);
        await expect(updater.refresh()).resolves.toBe(undefined);
      });
    });

    describe('when repo serves invalid root metadata', () => {
      beforeEach(() => {
        // Remove 404 response for 2.root.json
        const repoURL = new URL(baseURL);
        // Nock supports hostname and port, but its type declarations omit them.
        const interceptor = {
          hostname: repoURL.hostname,
          port: repoURL.port,
          path: '/metadata/2.root.json',
        };
        expect(nock.removeInterceptor(interceptor)).toBe(true);

        // Serve 2.root.json w/ invalid data
        nock(baseURL).get('/metadata/2.root.json').reply(200, {});
      });

      it('resolves with no error', async () => {
        const updater = new Updater(options);
        await expect(updater.refresh()).rejects.toThrow(TypeError);
      });
    });
  });

  describe('#getTargetInfo', () => {
    let subject: Updater;

    beforeEach(async () => {
      subject = new Updater(options);
      await subject.refresh();
    });

    describe('when the target exists', () => {
      it('returns the target info', async () => {
        const targetInfo = await subject.getTargetInfo(target.name);

        expect(targetInfo).toBeDefined();
        expect(targetInfo?.path).toEqual(target.name);
        expect(targetInfo?.length).toBe(target.content.length);
      });
    });

    describe('when the target does NOT exist', () => {
      it('returns undefined', async () => {
        const targetInfo = await subject.getTargetInfo('invalid-target.txt');
        expect(targetInfo).toBeUndefined();
      });
    });

    describe('when the forceCache option is true', () => {
      it('returns the target info', async () => {
        // Clear the repo mock so we can't possibly get the target from the remote
        clearMock();

        const offlineUpdater = new Updater({ ...options, forceCache: true });
        const targetInfo = await offlineUpdater.getTargetInfo(target.name);

        expect(targetInfo).toBeDefined();
        expect(targetInfo?.path).toEqual(target.name);
        expect(targetInfo?.length).toBe(target.content.length);
      });
    });
  });

  describe('#getTargetPath', () => {
    let subject: Updater;

    beforeEach(async () => {
      subject = new Updater(options);
      await subject.refresh();
    });

    describe('when the target exists in the cache', () => {
      beforeEach(() => {
        fs.writeFileSync(path.join(tufCacheDir, target.name), target.content);
      });

      it('returns the path', async () => {
        const targetInfo = await subject.getTargetInfo(target.name);
        const targetPath = await subject.findCachedTarget(targetInfo!);
        expect(targetPath).toEqual(path.join(tufCacheDir, target.name));
      });
    });

    describe('when the target does not exist in the cache', () => {
      it('returns undefined', async () => {
        const targetInfo = await subject.getTargetInfo(target.name);
        const targetPath = await subject.findCachedTarget(targetInfo!);
        expect(targetPath).toBeUndefined();
      });
    });

    describe('when the target exists in the cache but is out of date', () => {
      beforeEach(() => {
        fs.writeFileSync(path.join(tufCacheDir, target.name), 'bad content');
      });

      it('returns undefined', async () => {
        const targetInfo = await subject.getTargetInfo(target.name);
        const targetPath = await subject.findCachedTarget(targetInfo!);
        expect(targetPath).toBeUndefined();
      });
    });
  });

  describe('#downloadTarget', () => {
    let subject: Updater;

    beforeEach(async () => {
      subject = new Updater(options);
      await subject.refresh();
    });

    it('returns the path to the downloaded target', async () => {
      const targetInfo = await subject.getTargetInfo(target.name);
      assert(targetInfo);

      const targetPath = await subject.downloadTarget(targetInfo);
      expect(targetPath).toBeDefined();
      expect(targetPath).toEqual(path.join(tufCacheDir, target.name));
    });

    it('writes the file to the target directory', async () => {
      const targetInfo = await subject.getTargetInfo(target.name);
      assert(targetInfo);

      const targetPath = await subject.downloadTarget(targetInfo);
      expect(fs.readFileSync(targetPath, 'utf-8')).toEqual(target.content);
    });

    // Regression test for sigstore/sigstore-js#1752: a concurrent reader of
    // targetPath must never see a partially-written file. Writing directly
    // to targetPath with copyFileSync does not guarantee that; copying to a
    // temp file in the same directory and renaming it into place does,
    // since the rename is atomic.
    it('writes the target atomically: copy to a temp file, then rename into place', async () => {
      const targetInfo = await subject.getTargetInfo(target.name);
      assert(targetInfo);

      const copyFileSyncSpy = jest.spyOn(fs, 'copyFileSync');
      const renameSyncSpy = jest.spyOn(fs, 'renameSync');

      const targetPath = await subject.downloadTarget(targetInfo);

      expect(copyFileSyncSpy).toHaveBeenCalledTimes(1);
      const copyDestination = copyFileSyncSpy.mock.calls[0][1] as string;
      expect(copyDestination).not.toEqual(targetPath);
      expect(path.dirname(copyDestination)).toEqual(path.dirname(targetPath));

      expect(renameSyncSpy).toHaveBeenCalledTimes(1);
      expect(renameSyncSpy).toHaveBeenCalledWith(copyDestination, targetPath);

      expect(fs.readFileSync(targetPath, 'utf-8')).toEqual(target.content);
      expect(fs.existsSync(copyDestination)).toBe(false);

      copyFileSyncSpy.mockRestore();
      renameSyncSpy.mockRestore();
    });
  });
});
